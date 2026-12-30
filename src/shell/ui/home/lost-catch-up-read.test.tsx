import "fake-indexeddb/auto";
import "@/account/application/connect-contexts";
import { act, render, screen, waitFor } from "@testing-library/react";
import { createClient, type RealtimeChannel, type SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startLiveUpdates } from "@/account/application/live-updates";
import { startUp } from "@/account/application/start-up";
import type { SealedGroupLedgerMetadata } from "@/groups/infrastructure/group-metadata-wire";
import { useKeyStore } from "@/keys/application/keys-store";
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
import { invalidateReadAttempts } from "@/store/read-status";
import {
  G1 as PELADA,
  G2 as QUADRA,
  type Generated,
  keyRow,
  makeKeys,
  ME,
  OTHER,
  signedProofRow,
  VENDOR_SEED,
} from "@/test/keys-test-fixtures";
import { RealtimeServer } from "@/test/realtime-server";
import { DashboardContent } from "./dashboard-content";

const AT = "2026-12-27T20:00:00.000000Z";
const NO_SIGNAL = { data: null, error: { message: "TypeError: Failed to fetch" }, status: 0 };
const SOON = { timeout: 10_000 };
const ALL_GROUPS = "get_ledger_portfolio_since";
const GROUP_KEYS: Record<string, Uint8Array> = {
  [PELADA]: utf8("pelada-key-pelada-key-1808598240"),
  [QUADRA]: utf8("quadra-key-quadra-key-1808598241"),
};
const TOPICS = [`realtime:user:${ME}`, `realtime:group:${PELADA}`, `realtime:group:${QUADRA}`];

const genival: Person = { id: OTHER, handle: "genival", name: "Genival Moura", avatarUrl: null, isBot: false };
const profile: Person = { id: ME, handle: "teresinha", name: "Teresinha Vidal", avatarUrl: null, isBot: false };
const teresinha: Me = { ...profile, email: "teresinha@example.com", onboarded: true, notificationPreferences: {} };

type Args = {
  p_after_seq: number;
  p_group_id: string;
  p_user_ids: string[];
  p_versions: { expenseId: string }[];
  p_known: { groupId: string; afterSeq: number; digest: string | null }[];
};
type Content = { expenseId: string; versionNo: number; epoch: number; contentCt: string; createdAt: string };

let keys: { teresinha: Generated; genival: Generated };
let server: {
  groups: Record<string, { facts: Record<string, unknown>[]; contents: Content[] }>;
  loses: string | null;
  lost: number;
  answered: Record<string, number>;
};
let realtime: RealtimeServer;
let live: SupabaseClient;
let stop: () => void = () => {};

function metadataOf(groupId: string): SealedGroupLedgerMetadata {
  const { facts } = server.groups[groupId];
  return {
    group: {
      id: groupId,
      kind: "group",
      creatorId: OTHER,
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: facts.length,
      createdAt: AT,
    },
    dmCounterparty: null,
    dmState: "normal",
    members: [profile, genival].map((user) => ({
      groupId,
      userId: user.id,
      status: "accepted",
      invitedBy: null,
      acceptedAt: AT,
      user,
    })),
    lastEventId: facts.length,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: AT,
    archivedAt: null,
    financialHistorySharedAt: null,
    formerMembers: [],
    profile: null,
  };
}

function pageAfter(groupId: string, afterSeq: number) {
  const { facts } = server.groups[groupId];
  return { facts: facts.slice(afterSeq), ledgerVersion: facts.length, hasMore: false };
}

async function keyring() {
  const groupIds = Object.keys(server.groups);
  return {
    groups: groupIds.map((groupId) => ({ groupId, currentEpoch: 1, rotationRequiredAt: null })),
    wraps: await Promise.all(
      groupIds.map(async (groupId) => ({
        groupId,
        epoch: 1,
        sealed: toPgBytea(
          await hpkeSeal({
            recipientPublicRaw: keys.teresinha.encryption.publicRaw,
            info: utf8(KEYRING_WRAP_INFO),
            aad: keyringWrapAad(groupId, 1, ME, 1),
            plaintext: GROUP_KEYS[groupId],
          }),
        ),
      })),
    ),
    pending: [],
    epochs: await Promise.all(
      groupIds.map((groupId) =>
        signedProofRow(keys.genival, { groupId, epoch: 1, creatorId: OTHER, raw: GROUP_KEYS[groupId] }),
      ),
    ),
  };
}

async function dataFor(name: string, args: Args): Promise<unknown> {
  switch (name) {
    case "bootstrap_ledger":
      return { me: teresinha, groups: Object.keys(server.groups).map(metadataOf), serverTime: AT };
    case "get_user_blocks":
      return [];
    case "list_hosted_assignment_rooms":
    case "list_my_open_assignment_rooms":
    case "list_open_assignment_rooms":
      return { rooms: [] };
    case "get_account_keys":
      return [
        keyRow({ userId: ME, generation: 1, keys: keys.teresinha }),
        keyRow({ userId: OTHER, generation: 1, keys: keys.genival }),
      ].filter(({ userId }) => args.p_user_ids.includes(userId));
    case "get_my_keyring_state":
      return keyring();
    case ALL_GROUPS:
      return {
        groups: args.p_known.map(({ groupId, afterSeq, digest }) => {
          const { facts, contents } = server.groups[groupId];
          const current = String(facts.length).padStart(32, "0");
          const unchanged = digest === current;
          return {
            groupId,
            digest: current,
            currentEpoch: 1,
            metadata: unchanged ? null : metadataOf(groupId),
            ledger: unchanged ? null : pageAfter(groupId, afterSeq),
            contents: unchanged ? null : contents,
          };
        }),
      };
    case "get_group_ledger_metadata":
      return metadataOf(args.p_group_id);
    case "get_ledger_since":
      return pageAfter(args.p_group_id, args.p_after_seq);
    case "get_expense_content_versions": {
      const asked = new Set(args.p_versions.map(({ expenseId }) => expenseId));
      return server.groups[args.p_group_id].contents.filter(({ expenseId }) => asked.has(expenseId));
    }
    default:
      return null;
  }
}

async function reply(name: string, args: Args) {
  if (server.loses === name) {
    server.lost += 1;
    return NO_SIGNAL;
  }
  const data = await dataFor(name, args);
  server.answered[name] = (server.answered[name] ?? 0) + 1;
  return { data, error: null, status: 200 };
}

vi.mock("@supabase/ssr", () => ({
  createBrowserClient: () => ({
    rpc: (name: string, args: Args) => {
      const answer = reply(name, args);
      return Object.assign(answer, { abortSignal: () => answer });
    },
    auth: { getSession: async () => ({ data: { session: { user: { id: ME } } }, error: null }) },
    channel: (topic: string, options: { config: { private: boolean } }) => live.channel(topic, options),
    removeChannel: (channel: RealtimeChannel) => live.removeChannel(channel),
    get realtime() {
      return live.realtime;
    },
  }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/app",
}));

async function bill(
  groupId: string,
  input: {
    title: string;
    totalCents: number;
    paidBy: "teresinha" | "genival";
    shares: [teresinha: number, genival: number];
  },
): Promise<void> {
  const group = server.groups[groupId];
  const seq = group.facts.length + 1;
  const fact: ExpenseVersionMetadata = {
    kind: "expense_version",
    seq,
    groupId,
    expenseId: crypto.randomUUID(),
    versionNo: 1,
    authorId: OTHER,
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: 1,
    lifecycle: "active",
    participantUserIds: [ME, OTHER],
    guestIds: [],
    createdAt: new Date(Date.parse(AT) + seq * 60_000).toISOString().replace("Z", "000Z"),
  };
  const sealed = await sealExpenseVersion({
    metadata: fact,
    money: {
      v: 1,
      expenseType: "single_amount",
      totalCents: input.totalCents,
      participants: [
        { kind: "user", userId: ME },
        { kind: "user", userId: OTHER },
      ],
      shares: input.shares,
      payers: [{ participantIndex: input.paidBy === "teresinha" ? 0 : 1, amountCents: input.totalCents }],
      assignmentRoomId: null,
    },
    content: {
      v: 1,
      title: input.title,
      merchantName: null,
      occurredOn: "2026-12-27",
      serviceFeeBasisPoints: 0,
      fixedFeeCents: 0,
      items: [],
      itemAssignments: null,
      splitMethod: "equal",
    },
    epochKey: await importAeadKey(GROUP_KEYS[groupId]),
    signingKey: await importSigningKey(keys.genival.identity.privatePkcs8),
    prevHash: new Uint8Array(32),
  });
  const { expenseId, versionNo, epoch, createdAt } = fact;
  group.facts.push({
    ...fact,
    moneyCt: toPgBytea(sealed.moneyCt),
    contentHash: toPgBytea(sealed.contentHash),
    prevHash: toPgBytea(sealed.prevHash),
    signature: toPgBytea(sealed.signature),
  });
  group.contents.push({ expenseId, versionNo, epoch, createdAt, contentCt: toPgBytea(sealed.contentCt) });
}

const balance = () => screen.getByRole("region", { name: "Seu saldo" });

async function openInicio(): Promise<void> {
  render(<DashboardContent />);
  await act(() => startUp());
  await waitFor(() => expect(balance()).toHaveTextContent(/R\$\s60,52/), SOON);
  act(() => {
    stop = startLiveUpdates();
  });
  await waitFor(() => {
    expect(TOPICS.every((topic) => realtime.hears(topic))).toBe(true);
    expect(server.answered[ALL_GROUPS]).toBe(2);
  }, SOON);
}

async function signalDropsAndReturnsSlow(): Promise<void> {
  realtime.dropSignal();
  realtime.stall(11_300);
  await act(() => vi.advanceTimersByTimeAsync(9_000));
  expect(TOPICS.some((topic) => realtime.hears(topic))).toBe(false);
}

beforeEach(async () => {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
    shouldAdvanceTime: true,
  });
  startNewSession();
  invalidateReadAttempts();
  useAppStore.getState().reset();
  useKeyStore.getState().reset();
  await Promise.all([wipeKeystore(ME), wipeLedgerCache()]);
  realtime = new RealtimeServer();
  live = createClient("http://localhost:54321", "test-anon-key", {
    accessToken: async () => "session-token",
    realtime: { transport: realtime.transport },
  });
  keys = { teresinha: await makeKeys(), genival: await makeKeys() };
  server = {
    groups: Object.fromEntries(
      [PELADA, QUADRA].map((groupId) => [
        groupId,
        {
          facts: [ME, OTHER].map((userId, index) => ({
            kind: "membership",
            seq: index + 1,
            groupId,
            userId,
            change: "accepted",
            createdAt: AT,
          })),
          contents: [],
        },
      ]),
    ),
    loses: null,
    lost: 0,
    answered: {},
  };
  await saveAccountBundle({
    userId: ME,
    generation: 1,
    bundle: accountBundleBytes(
      ME,
      1,
      keys.teresinha.identity.privatePkcs8,
      keys.teresinha.encryption.privatePkcs8,
      VENDOR_SEED,
    ),
  });
  useAppStore.setState({ me: teresinha, hydrated: true });
  useKeyStore.getState().setAccount(await loadAccount(ME));
  await bill(PELADA, { title: "Churrasco da pelada", totalCents: 18_085, paidBy: "genival", shares: [9_043, 9_042] });
  await bill(QUADRA, { title: "Aluguel da quadra", totalCents: 5_982, paidBy: "teresinha", shares: [2_991, 2_991] });
});

afterEach(() => {
  stop();
  stop = () => {};
  vi.useRealTimers();
});

describe("Início when the signal drops and the channels are slow to open again", () => {
  it("counts a bill that landed in between", async () => {
    await openInicio();

    await signalDropsAndReturnsSlow();
    await bill(PELADA, { title: "Gelo e carvão", totalCents: 9_824, paidBy: "genival", shares: [4_912, 4_912] });

    await waitFor(() => expect(balance()).toHaveTextContent(/R\$\s109,64/), SOON);
  });

  it("stops showing the old balance as the balance when the read of that bill is lost", async () => {
    await openInicio();

    await signalDropsAndReturnsSlow();
    await bill(PELADA, { title: "Gelo e carvão", totalCents: 9_824, paidBy: "genival", shares: [4_912, 4_912] });
    server.loses = ALL_GROUPS;
    await waitFor(() => expect(server.lost).toBeGreaterThan(0), SOON);

    await waitFor(() => expect(balance()).toHaveTextContent("Alguns grupos não abriram"), SOON);
    expect(balance()).not.toHaveTextContent(/60,52/);

    server.loses = null;
    await act(() => startUp());
    await waitFor(() => expect(balance()).toHaveTextContent(/R\$\s109,64/), SOON);
  });

  it("keeps the balance when the lost read had nothing new to bring", async () => {
    await openInicio();

    await signalDropsAndReturnsSlow();
    server.loses = ALL_GROUPS;
    await waitFor(() => expect(server.lost).toBe(3), SOON);
    await act(() => vi.advanceTimersByTimeAsync(5_000));

    expect(server.lost).toBe(3);
    expect(balance()).toHaveTextContent(/R\$\s60,52/);
  });
});
