import "fake-indexeddb/auto";
import "@/account/application/connect-contexts";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleLedgerBroadcast } from "@/account/application/live-broadcasts";
import { resetChatCatchUp } from "@/conversations/application/catch-up-chat";
import { handleUserChatBroadcast } from "@/conversations/application/live-chat";
import type { LedgerEvent } from "@/conversations/domain/message";
import { loadGroup } from "@/groups/application/load-group";
import type { SealedGroupLedgerMetadata } from "@/groups/infrastructure/group-metadata-wire";
import { sealChat } from "@/groups/infrastructure/message-format";
import type { SealedChatLive } from "@/groups/infrastructure/message-wire";
import { useKeyStore } from "@/keys/application/keys-store";
import { requestGroupKeys } from "@/keys/application/load-group-keys";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { wipeKeystore } from "@/keys/infrastructure/key-database";
import { loadAccount, saveAccountBundle } from "@/keys/infrastructure/key-storage";
import { hpkeSeal } from "@/keys/infrastructure/key-wrapping";
import { accountBundleBytes, KEYRING_WRAP_INFO, keyringWrapAad } from "@/keys/infrastructure/labels";
import { importSigningKey } from "@/keys/infrastructure/signing";
import { type ExpenseVersionMetadata, sealExpenseVersion } from "@/ledger/infrastructure/fact-envelope";
import { wipeLedgerCache } from "@/ledger/infrastructure/ledger-cache";
import type { Me, Person } from "@/people/domain/person";
import { startNewSession } from "@/shared/backend/session";
import { toPgBytea, utf8 } from "@/shared/kernel/bytes";
import { useAppStore } from "@/store/app-store";
import { conversationReadKey } from "@/store/read-keys";
import { invalidateReadAttempts } from "@/store/read-status";
import {
  G1 as GROUP,
  type Generated,
  keyRow,
  makeKeys,
  ME,
  OTHER,
  signedProofRow,
  VENDOR_SEED,
} from "@/test/keys-test-fixtures";
import { GroupChatClient } from "./group-chat-client";

const AT = "2026-12-27T20:00:00.000000Z";
const NO_SIGNAL = { data: null, error: { message: "TypeError: Failed to fetch" }, status: 0 };
const SOON = { timeout: 10_000 };
const GROUP_KEY = utf8("rodizio-key-rodizio-key-16966279");
const PAGE_SIZE = 50;

const zilda: Me = {
  id: ME,
  handle: "zilda",
  name: "Zilda Prado",
  avatarUrl: null,
  isBot: false,
  email: "zilda@example.com",
  onboarded: true,
  notificationPreferences: {},
};
const raimundo: Person = { id: OTHER, handle: "raimundo", name: "Raimundo Teles", avatarUrl: null, isBot: false };

type Args = {
  p_after_seq: number;
  p_user_ids: string[];
  p_versions: { expenseId: string }[];
  p_message_before_created_at: string | null;
  p_event_before_created_at: string | null;
};
type Reply = { data: unknown; error: unknown; status: number };

let keys: { zilda: Generated; raimundo: Generated };
let server: {
  facts: Record<string, unknown>[];
  contents: { expenseId: string; versionNo: number; epoch: number; contentCt: string; createdAt: string }[];
  messages: SealedChatLive[];
  events: LedgerEvent[];
  offline: boolean;
  loses: string | null;
  neverAnswers: string | null;
  lost: number;
};

function minuteAfterStart(minute: number): string {
  return new Date(Date.parse(AT) + minute * 60_000).toISOString().replace("Z", "000Z");
}

function newestPage<Row extends { id: string | number; createdAt: string }>(
  rows: readonly Row[],
  before: string | null,
) {
  const asked = rows.filter(({ createdAt }) => before === null || createdAt < before).reverse();
  const page = asked.slice(0, PAGE_SIZE);
  const complete = asked.length <= PAGE_SIZE;
  const { id, createdAt } = page.at(-1) ?? { id: "", createdAt: AT };
  return { page, complete, cursor: complete ? null : { id, createdAt } };
}

function metadata(): SealedGroupLedgerMetadata {
  const { id, handle, name, avatarUrl, isBot } = zilda;
  const viewer: Person = { id, handle, name, avatarUrl, isBot };
  return {
    group: {
      id: GROUP,
      kind: "group",
      creatorId: OTHER,
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: server.facts.length,
      createdAt: AT,
    },
    dmCounterparty: null,
    dmState: "normal",
    members: [viewer, raimundo].map((user) => ({
      groupId: GROUP,
      userId: user.id,
      status: "accepted",
      invitedBy: null,
      acceptedAt: AT,
      user,
    })),
    lastEventId: server.events.length,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: AT,
    archivedAt: null,
    financialHistorySharedAt: null,
    formerMembers: [],
    profile: null,
  };
}

async function keyring() {
  const sealed = await hpkeSeal({
    recipientPublicRaw: keys.zilda.encryption.publicRaw,
    info: utf8(KEYRING_WRAP_INFO),
    aad: keyringWrapAad(GROUP, 1, ME, 1),
    plaintext: GROUP_KEY,
  });
  return {
    groups: [{ groupId: GROUP, currentEpoch: 1, rotationRequiredAt: null }],
    wraps: [{ groupId: GROUP, epoch: 1, sealed: toPgBytea(sealed) }],
    pending: [],
    epochs: [await signedProofRow(keys.raimundo, { groupId: GROUP, epoch: 1, creatorId: OTHER, raw: GROUP_KEY })],
  };
}

async function dataFor(name: string, args: Args): Promise<unknown> {
  switch (name) {
    case "get_account_keys":
      return [
        keyRow({ userId: ME, generation: 1, keys: keys.zilda }),
        keyRow({ userId: OTHER, generation: 1, keys: keys.raimundo }),
      ].filter(({ userId }) => args.p_user_ids.includes(userId));
    case "get_my_keyring_state":
      return keyring();
    case "get_group_ledger_metadata":
      return metadata();
    case "get_ledger_since":
      return { facts: server.facts.slice(args.p_after_seq), ledgerVersion: server.facts.length, hasMore: false };
    case "get_expense_content_versions": {
      const asked = new Set(args.p_versions.map(({ expenseId }) => expenseId));
      return server.contents.filter(({ expenseId }) => asked.has(expenseId));
    }
    case "get_ledger_conversation": {
      const messages = newestPage(server.messages, args.p_message_before_created_at);
      const events = newestPage(server.events, args.p_event_before_created_at);
      return {
        messages: messages.page,
        messageCursor: messages.cursor,
        messagesComplete: messages.complete,
        events: events.page,
        eventCursor: events.cursor,
        eventsComplete: events.complete,
        readWatermark: null,
      };
    }
    default:
      return null;
  }
}

async function reply(name: string, args: Args): Promise<Reply> {
  if (server.neverAnswers === name) {
    server.neverAnswers = null;
    return Promise.withResolvers<Reply>().promise;
  }
  if (server.offline || server.loses === name) {
    server.loses = null;
    server.lost += 1;
    return NO_SIGNAL;
  }
  return { data: await dataFor(name, args), error: null, status: 200 };
}

vi.mock("@supabase/ssr", () => ({
  createBrowserClient: () => ({
    rpc: (name: string, args: Args) => {
      const answer = reply(name, args);
      return Object.assign(answer, { abortSignal: () => answer });
    },
    auth: { getSession: async () => ({ data: { session: { user: { id: ME } } }, error: null }) },
  }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => `/app/groups/${GROUP}/chat`,
}));

async function storeMessage(text: string): Promise<SealedChatLive> {
  const position = server.messages.length + 1;
  const clientId = crypto.randomUUID();
  const sealed = await sealChat({
    scope: { groupId: GROUP, clientId, senderId: OTHER, senderGeneration: 1, epoch: 1 },
    key: await importAeadKey(GROUP_KEY),
    signingKey: await importSigningKey(keys.raimundo.identity.privatePkcs8),
    text,
  });
  const message: SealedChatLive = {
    id: crypto.randomUUID(),
    clientId,
    groupId: GROUP,
    senderId: OTHER,
    createdAt: minuteAfterStart(position),
    sender: raimundo,
    erased: false,
    epoch: 1,
    senderGeneration: 1,
    ct: toPgBytea(sealed.ct),
    commitment: toPgBytea(sealed.commitment),
    signature: toPgBytea(sealed.signature),
  };
  server.messages.push(message);
  return message;
}

async function raimundoWrites(text: string): Promise<void> {
  const message = await storeMessage(text);
  await act(() => handleUserChatBroadcast({ group_id: GROUP, message }, { viewerId: ME, isCurrent: () => true }));
}

async function storeBill(title: string, totalCents: number, shares: [zilda: number, raimundo: number]): Promise<void> {
  const position = server.facts.length + 1;
  const fact: ExpenseVersionMetadata = {
    kind: "expense_version",
    seq: position,
    groupId: GROUP,
    expenseId: crypto.randomUUID(),
    versionNo: 1,
    authorId: OTHER,
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: 1,
    lifecycle: "active",
    participantUserIds: [ME, OTHER],
    guestIds: [],
    createdAt: minuteAfterStart(position),
  };
  const sealed = await sealExpenseVersion({
    metadata: fact,
    money: {
      v: 1,
      expenseType: "single_amount",
      totalCents,
      participants: [
        { kind: "user", userId: ME },
        { kind: "user", userId: OTHER },
      ],
      shares,
      payers: [{ participantIndex: 1, amountCents: totalCents }],
      assignmentRoomId: null,
    },
    content: {
      v: 1,
      title,
      merchantName: null,
      occurredOn: "2026-12-27",
      serviceFeeBasisPoints: 0,
      fixedFeeCents: 0,
      items: [],
      itemAssignments: null,
      splitMethod: "equal",
    },
    epochKey: await importAeadKey(GROUP_KEY),
    signingKey: await importSigningKey(keys.raimundo.identity.privatePkcs8),
    prevHash: new Uint8Array(32),
  });
  const { expenseId, versionNo, epoch, createdAt } = fact;
  server.facts.push({
    ...fact,
    moneyCt: toPgBytea(sealed.moneyCt),
    contentHash: toPgBytea(sealed.contentHash),
    prevHash: toPgBytea(sealed.prevHash),
    signature: toPgBytea(sealed.signature),
  });
  server.contents.push({ expenseId, versionNo, epoch, createdAt, contentCt: toPgBytea(sealed.contentCt) });
  server.events.push({
    id: server.events.length + 1,
    groupId: GROUP,
    actorId: OTHER,
    kind: "expense_created",
    expenseId,
    settlementId: null,
    subjectUserId: null,
    payload: {},
    createdAt,
    actor: raimundo,
    ledgerPosition: { seq: position, versionNo: 1 },
  });
}

async function raimundoPays(
  title: string,
  totalCents: number,
  shares: [zilda: number, raimundo: number],
): Promise<void> {
  await storeBill(title, totalCents, shares);
  act(() =>
    handleLedgerBroadcast(GROUP, {
      group_id: GROUP,
      ledger_version: server.facts.length,
      event_id: server.events.length,
    }),
  );
}

async function zildaOwes(amount: RegExp): Promise<void> {
  await waitFor(() => expect(screen.getByText("Você deve").closest("p")).toHaveTextContent(amount), SOON);
}

async function openTheChat(): Promise<void> {
  render(<GroupChatClient groupId={GROUP} />);
  expect(await screen.findByText("Cheguei no rodízio", {}, SOON)).toBeInTheDocument();
  await zildaOwes(/R\$\s84,83$/);
  await waitFor(() => expect(useAppStore.getState().conversations[GROUP].reconcile.status).toBe("ready"), SOON);
}

beforeEach(async () => {
  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
  startNewSession();
  invalidateReadAttempts();
  resetChatCatchUp();
  useAppStore.getState().reset();
  useKeyStore.getState().reset();
  await Promise.all([wipeKeystore(ME), wipeLedgerCache()]);
  keys = { zilda: await makeKeys(), raimundo: await makeKeys() };
  server = {
    facts: [ME, OTHER].map((userId, index) => ({
      kind: "membership",
      seq: index + 1,
      groupId: GROUP,
      userId,
      change: "accepted",
      createdAt: AT,
    })),
    contents: [],
    messages: [],
    events: [],
    offline: false,
    loses: null,
    neverAnswers: null,
    lost: 0,
  };
  await saveAccountBundle({
    userId: ME,
    generation: 1,
    bundle: accountBundleBytes(
      ME,
      1,
      keys.zilda.identity.privatePkcs8,
      keys.zilda.encryption.privatePkcs8,
      VENDOR_SEED,
    ),
  });
  useAppStore.setState({ me: zilda, hydrated: true });
  useKeyStore.getState().setAccount(await loadAccount(ME));
  await requestGroupKeys();
  await raimundoWrites("Cheguei no rodízio");
  await raimundoPays("Rodízio", 16_966, [8_483, 8_483]);
  const { group, ...meta } = metadata();
  useAppStore.getState().applyLedgerMetadata([
    {
      ...meta,
      lastMessage: null,
      overview: { avatar: { kind: "initials" } },
      group: { ...group, name: "Rodízio de domingo" },
    },
  ]);
  await loadGroup(GROUP);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("an open group chat on a weak signal", () => {
  it("shows the last message once the signal is back after its read was lost", async () => {
    await openTheChat();

    server.offline = true;
    await raimundoWrites("A minha parte já paguei");
    await waitFor(() => expect(server.lost).toBeGreaterThan(0), SOON);
    await raimundoWrites("Me manda R$ 84,83 no Pix");
    expect(screen.queryByText("Me manda R$ 84,83 no Pix")).not.toBeInTheDocument();
    server.offline = false;

    expect(await screen.findByText("Me manda R$ 84,83 no Pix", {}, SOON)).toBeInTheDocument();
  });

  it("shows a bill that was recorded while the read of its card was lost", async () => {
    await openTheChat();

    server.loses = "get_ledger_conversation";
    await raimundoPays("Estacionamento", 6_279, [3_140, 3_139]);

    await zildaOwes(/R\$\s116,23$/);
    expect(await screen.findByText(/Estacionamento/, {}, SOON)).toBeInTheDocument();
  });

  it("shows the messages that arrived while a read never got an answer", async () => {
    await openTheChat();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });

    server.neverAnswers = "get_ledger_conversation";
    await raimundoWrites("Vou pedir a conta");
    await waitFor(() => expect(server.neverAnswers).toBeNull(), SOON);
    await raimundoWrites("Deu R$ 169,66");
    await act(() => vi.advanceTimersByTimeAsync(60_000));

    expect(await screen.findByText("Deu R$ 169,66", {}, SOON)).toBeInTheDocument();
  });

  it("counts the bills recorded while a read of the group never got an answer", async () => {
    await openTheChat();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });

    server.neverAnswers = "get_group_ledger_metadata";
    await raimundoPays("Estacionamento", 6_279, [3_140, 3_139]);
    await waitFor(() => expect(server.neverAnswers).toBeNull(), SOON);
    await raimundoPays("Sorvete", 2_796, [1_398, 1_398]);
    await act(() => vi.advanceTimersByTimeAsync(60_000));

    await zildaOwes(/R\$\s130,21$/);
  });
});

describe("an open group chat with a long history", () => {
  const olderButton = () => screen.queryByRole("button", { name: "Carregar anteriores" });

  async function loadOlderUntil(text: string): Promise<void> {
    await waitFor(() => expect(useAppStore.getState().reads[conversationReadKey(GROUP)].status).toBe("ready"), SOON);
    await waitFor(() => expect(olderButton()).toBeEnabled(), SOON);
    fireEvent.click(screen.getByRole("button", { name: "Carregar anteriores" }));
    expect(await screen.findByText(text, {}, SOON)).toBeInTheDocument();
  }

  beforeEach(async () => {
    for (let number = 2; number <= 101; number += 1) await storeMessage(`Recado ${number}`);
    for (let number = 2; number <= 51; number += 1) await storeBill(`Conta ${number}`, 2_000, [1_000, 1_000]);
    render(<GroupChatClient groupId={GROUP} />);
    expect(await screen.findByText("Recado 52", {}, SOON)).toBeInTheDocument();
    await zildaOwes(/R\$\s584,83$/);
    await loadOlderUntil("Recado 2");
    await loadOlderUntil("Cheguei no rodízio");
  }, 60_000);

  it("stops offering older messages once the first one is on screen", async () => {
    expect(screen.getByText("Rodízio")).toBeInTheDocument();
    expect(olderButton()).not.toBeInTheDocument();
  }, 30_000);

  it("does not offer them again when a new bill arrives", async () => {
    await raimundoPays("Estacionamento", 6_279, [3_140, 3_139]);

    expect(await screen.findByText("Estacionamento", {}, SOON)).toBeInTheDocument();
    expect(olderButton()).not.toBeInTheDocument();
  }, 30_000);
});
