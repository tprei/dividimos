import "fake-indexeddb/auto";
import "@/account/application/connect-contexts";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleLedgerBroadcast } from "@/account/application/live-broadcasts";
import NewBillPage from "@/app/app/bill/new/page";
import { resetChatCatchUp } from "@/conversations/application/catch-up-chat";
import { chargeAttempts } from "@/conversations/application/quick-expense-attempts";
import type { LedgerEvent } from "@/conversations/domain/message";
import { useDraftStore } from "@/expenses/application/draft-store";
import { loadGroup } from "@/groups/application/load-group";
import type { SealedGroupLedgerMetadata } from "@/groups/infrastructure/group-metadata-wire";
import { useKeyStore } from "@/keys/application/keys-store";
import { requestGroupKeys } from "@/keys/application/load-group-keys";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { sha256 } from "@/keys/infrastructure/hash";
import { wipeKeystore } from "@/keys/infrastructure/key-database";
import { loadAccount, saveAccountBundle } from "@/keys/infrastructure/key-storage";
import { hpkeSeal } from "@/keys/infrastructure/key-wrapping";
import { accountBundleBytes, KEYRING_WRAP_INFO, keyringWrapAad } from "@/keys/infrastructure/labels";
import { importSigningKey } from "@/keys/infrastructure/signing";
import type {
  ExpenseVersionArgs,
  SettlementVersionArgs,
  SettlementVoidArgs,
} from "@/ledger/infrastructure/append-wire";
import { clearAttemptIds } from "@/ledger/infrastructure/attempt-storage";
import { type ExpenseVersionMetadata, sealExpenseVersion } from "@/ledger/infrastructure/fact-envelope";
import { wipeLedgerCache } from "@/ledger/infrastructure/ledger-cache";
import type { Me, Person } from "@/people/domain/person";
import type * as PixKeysModule from "@/settlements/application/pix-keys";
import { startNewSession } from "@/shared/backend/session";
import { fromPgBytea, toPgBytea, utf8 } from "@/shared/kernel/bytes";
import { useAppStore } from "@/store/app-store";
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
const SOON = { timeout: 10_000 };
const GROUP_KEY = utf8("peixada-key-peixada-key-30091258");

const jandira: Person = { id: ME, handle: "jandira", name: "Jandira Lopes", avatarUrl: null, isBot: false };
const viewer: Me = { ...jandira, email: "jandira@example.com", onboarded: true, notificationPreferences: {} };
const osvaldo: Person = { id: OTHER, handle: "osvaldo", name: "Osvaldo Brito", avatarUrl: null, isBot: false };

type ReadArgs = { p_after_seq: number; p_user_ids: string[]; p_versions: { expenseId: string }[] };
type Args = ReadArgs & SettlementVersionArgs & SettlementVoidArgs & ExpenseVersionArgs;
type Reply = { data: unknown; error: { message: string } | null; status: number };
type Write = "append_settlement" | "append_settlement_void" | "append_expense_version";

let keys: { jandira: Generated; osvaldo: Generated };
let server: {
  facts: Record<string, unknown>[];
  contents: { expenseId: string; versionNo: number; epoch: number; contentCt: string; createdAt: string }[];
  events: LedgerEvent[];
  neverAnswers: { write: Write; stores: boolean } | null;
  arrivesLate: (() => Reply | Promise<Reply>) | null;
};

function metadata(): SealedGroupLedgerMetadata {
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
    members: [jandira, osvaldo].map((user) => ({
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
    recipientPublicRaw: keys.jandira.encryption.publicRaw,
    info: utf8(KEYRING_WRAP_INFO),
    aad: keyringWrapAad(GROUP, 1, ME, 1),
    plaintext: GROUP_KEY,
  });
  return {
    groups: [{ groupId: GROUP, currentEpoch: 1, rotationRequiredAt: null }],
    wraps: [{ groupId: GROUP, epoch: 1, sealed: toPgBytea(sealed) }],
    pending: [],
    epochs: [await signedProofRow(keys.osvaldo, { groupId: GROUP, epoch: 1, creatorId: OTHER, raw: GROUP_KEY })],
  };
}

function recordEvent(event: Pick<LedgerEvent, "actorId" | "kind" | "expenseId" | "settlementId" | "actor">): number {
  const seq = server.facts.length;
  const id = server.events.length + 1;
  server.events.push({
    id,
    groupId: GROUP,
    subjectUserId: null,
    payload: {},
    createdAt: AT,
    ledgerPosition: { seq, versionNo: event.expenseId === null ? null : 1 },
    ...event,
  });
  return id;
}

function storePayment(args: Args): Reply {
  const settlementId = args.p_settlement_id;
  const prior = server.facts.find((fact) => fact.kind === "settlement" && fact.settlementId === settlementId);
  if (prior !== undefined)
    return { data: { settlementId, ledgerVersion: prior.seq, eventId: null }, error: null, status: 200 };
  const seq = server.facts.length + 1;
  server.facts.push({
    kind: "settlement",
    seq,
    groupId: GROUP,
    settlementId,
    operationId: args.p_operation_id,
    fromKind: args.p_from_kind,
    fromId: args.p_from_id,
    toUserId: args.p_to_user_id,
    authorId: ME,
    authorGeneration: args.p_author_generation,
    epoch: args.p_epoch,
    schemaVersion: args.p_schema_version,
    moneyCt: args.p_money_ct,
    signature: args.p_signature,
    allowOverpay: args.p_allow_overpay === true,
    bill: null,
    createdAt: AT,
  });
  const eventId = recordEvent({
    actorId: ME,
    kind: "settlement_recorded",
    expenseId: null,
    settlementId,
    actor: jandira,
  });
  return { data: { settlementId, ledgerVersion: seq, eventId }, error: null, status: 200 };
}

function storeVoid(args: Args): Reply {
  const settlementId = args.p_settlement_id;
  if (server.facts.some((fact) => fact.kind === "settlement_void" && fact.settlementId === settlementId)) {
    return { data: null, error: { message: "settlement_voided" }, status: 400 };
  }
  const seq = server.facts.length + 1;
  server.facts.push({
    kind: "settlement_void",
    seq,
    groupId: GROUP,
    settlementId,
    authorId: ME,
    authorGeneration: args.p_author_generation,
    signature: args.p_signature,
    createdAt: AT,
  });
  const eventId = recordEvent({
    actorId: ME,
    kind: "settlement_voided",
    expenseId: null,
    settlementId,
    actor: jandira,
  });
  return { data: { ledgerVersion: seq, eventId }, error: null, status: 200 };
}

async function storeBill(args: Args): Promise<Reply> {
  const expenseId = args.p_expense_id;
  const contentHash = toPgBytea(await sha256(fromPgBytea(args.p_content_ct)));
  const prior = server.facts.find((fact) => fact.kind === "expense_version" && fact.expenseId === expenseId);
  if (prior !== undefined) {
    return { data: { expenseId, versionNo: 1, ledgerVersion: prior.seq, eventId: null }, error: null, status: 200 };
  }
  const seq = server.facts.length + 1;
  server.facts.push({
    kind: "expense_version",
    seq,
    groupId: GROUP,
    expenseId,
    versionNo: 1,
    authorId: ME,
    authorGeneration: args.p_author_generation,
    epoch: args.p_epoch,
    schemaVersion: args.p_schema_version,
    lifecycle: args.p_lifecycle,
    participantUserIds: args.p_participant_user_ids,
    guestIds: args.p_guest_ids,
    moneyCt: args.p_money_ct,
    contentHash,
    prevHash: args.p_prev_hash,
    signature: args.p_signature,
    createdAt: AT,
  });
  server.contents.push({ expenseId, versionNo: 1, epoch: args.p_epoch, createdAt: AT, contentCt: args.p_content_ct });
  const eventId = recordEvent({ actorId: ME, kind: "expense_created", expenseId, settlementId: null, actor: jandira });
  return { data: { expenseId, versionNo: 1, ledgerVersion: seq, eventId }, error: null, status: 200 };
}

const STORES: Record<Write, (args: Args) => Reply | Promise<Reply>> = {
  append_settlement: storePayment,
  append_settlement_void: storeVoid,
  append_expense_version: storeBill,
};

function isWrite(name: string): name is Write {
  return Object.hasOwn(STORES, name);
}

async function read(name: string, args: Args): Promise<unknown> {
  switch (name) {
    case "get_account_keys":
      return [
        keyRow({ userId: ME, generation: 1, keys: keys.jandira }),
        keyRow({ userId: OTHER, generation: 1, keys: keys.osvaldo }),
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
    case "get_ledger_conversation":
      return {
        messages: [],
        messageCursor: null,
        messagesComplete: true,
        events: server.events,
        eventCursor: null,
        eventsComplete: true,
        readWatermark: null,
      };
    default:
      return null;
  }
}

async function reply(name: string, args: Args): Promise<Reply> {
  if (!isWrite(name)) return { data: await read(name, args), error: null, status: 200 };
  const store = STORES[name];
  if (server.neverAnswers?.write !== name) return store(args);
  if (server.neverAnswers.stores) await store(args);
  else server.arrivesLate = () => store(args);
  server.neverAnswers = null;
  return Promise.withResolvers<Reply>().promise;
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
const nav = vi.hoisted(() => ({
  router: { push: vi.fn<(url: string) => void>(), replace: vi.fn<(url: string) => void>(), back: vi.fn() },
  search: new URLSearchParams(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => nav.router,
  usePathname: () => `/app/groups/${GROUP}/chat`,
  useSearchParams: () => nav.search,
}));
vi.mock("@/settlements/application/pix-keys", async (importOriginal) => ({
  ...(await importOriginal<typeof PixKeysModule>()),
  openPixCode: async () => (cents: number) => `pix-${cents}`,
}));
const toastSuccess = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());
vi.mock("react-hot-toast", () => ({
  default: Object.assign(vi.fn(), { error: toastError, success: toastSuccess, dismiss: vi.fn() }),
}));

async function osvaldoPays(
  title: string,
  totalCents: number,
  shares: [jandira: number, osvaldo: number],
): Promise<void> {
  const expenseId = crypto.randomUUID();
  const fact: ExpenseVersionMetadata = {
    kind: "expense_version",
    seq: server.facts.length + 1,
    groupId: GROUP,
    expenseId,
    versionNo: 1,
    authorId: OTHER,
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: 1,
    lifecycle: "active",
    participantUserIds: [ME, OTHER],
    guestIds: [],
    createdAt: AT,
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
    signingKey: await importSigningKey(keys.osvaldo.identity.privatePkcs8),
    prevHash: new Uint8Array(32),
  });
  server.facts.push({
    ...fact,
    moneyCt: toPgBytea(sealed.moneyCt),
    contentHash: toPgBytea(sealed.contentHash),
    prevHash: toPgBytea(sealed.prevHash),
    signature: toPgBytea(sealed.signature),
  });
  server.contents.push({ expenseId, versionNo: 1, epoch: 1, createdAt: AT, contentCt: toPgBytea(sealed.contentCt) });
  recordEvent({ actorId: OTHER, kind: "expense_created", expenseId, settlementId: null, actor: osvaldo });
}

const stored = (kind: "settlement" | "settlement_void" | "expense_version") =>
  server.facts.filter((fact) => fact.kind === kind).length;

const jandiraOwes = (amount: RegExp) =>
  waitFor(() => expect(screen.getByText("Você deve").closest("p")).toHaveTextContent(amount), SOON);

const enabled = (name: RegExp, container: HTMLElement = document.body) =>
  waitFor(() => {
    const button = within(container).getByRole("button", { name });
    expect(button).toBeEnabled();
    return button;
  }, SOON);

function freezeWaits(): void {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
}

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

async function sendHalfFromTheSheet(): Promise<void> {
  fireEvent.click(await enabled(/^Adicionar$/));
  fireEvent.click(await enabled(/^Registrar pagamento$/));
  fireEvent.click(await enabled(/^Metade R\$\s64,71$/));
  fireEvent.click(await enabled(/^Registrar R\$\s64,71$/));
}

async function fillCharge(amount: string): Promise<void> {
  fireEvent.click(await enabled(/^Adicionar$/));
  fireEvent.click(await enabled(/^Nova cobrança$/));
  fireEvent.change(await screen.findByTestId("quick-charge-amount"), { target: { value: amount } });
}

async function storedAndBroadcast(): Promise<void> {
  await waitFor(() => expect(stored("settlement")).toBe(1), SOON);
  act(() =>
    handleLedgerBroadcast(GROUP, {
      group_id: GROUP,
      ledger_version: server.facts.length,
      event_id: server.events.length,
    }),
  );
}

beforeEach(async () => {
  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
  toastSuccess.mockReset();
  toastError.mockReset();
  nav.router.push.mockReset();
  nav.router.replace.mockReset();
  chargeAttempts.setState({ entries: {} });
  clearAttemptIds();
  useDraftStore.getState().reset();
  startNewSession();
  invalidateReadAttempts();
  resetChatCatchUp();
  useAppStore.getState().reset();
  useKeyStore.getState().reset();
  await Promise.all([wipeKeystore(ME), wipeLedgerCache()]);
  keys = { jandira: await makeKeys(), osvaldo: await makeKeys() };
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
    events: [],
    neverAnswers: null,
    arrivesLate: null,
  };
  await saveAccountBundle({
    userId: ME,
    generation: 1,
    bundle: accountBundleBytes(
      ME,
      1,
      keys.jandira.identity.privatePkcs8,
      keys.jandira.encryption.privatePkcs8,
      VENDOR_SEED,
    ),
  });
  useAppStore.setState({ me: viewer, hydrated: true });
  useKeyStore.getState().setAccount(await loadAccount(ME));
  await requestGroupKeys();
  await osvaldoPays("Peixada", 25_884, [12_942, 12_942]);
  const { group, ...meta } = metadata();
  useAppStore.getState().applyLedgerMetadata([
    {
      ...meta,
      lastMessage: null,
      overview: { avatar: { kind: "initials" } },
      group: { ...group, name: "Feira de sábado" },
    },
  ]);
  await loadGroup(GROUP);
  render(<GroupChatClient groupId={GROUP} />);
  await jandiraOwes(/R\$\s129,42$/);
  await waitFor(() => expect(useAppStore.getState().conversations[GROUP]?.reconcile.status).toBe("ready"), SOON);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("a payment whose request never gets an answer", () => {
  it("lets go of the Pix dialog once the ledger shows the half that was stored", async () => {
    fireEvent.click(await enabled(/^Pagar R\$\s129,42$/));
    const dialog = await screen.findByRole("dialog", { name: "Pagar Osvaldo Brito" }, SOON);
    fireEvent.click(await enabled(/^Metade R\$\s64,71$/, dialog));
    freezeWaits();
    server.neverAnswers = { write: "append_settlement", stores: true };
    fireEvent.click(await enabled(/^Já paguei de outro jeito$/, dialog));
    await storedAndBroadcast();
    await wait(60_000);

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument(), SOON);
    await jandiraOwes(/R\$\s64,71$/);
    expect(stored("settlement")).toBe(1);
  });

  it("brings the whole debt back when the half never reached the server, and stores the next try once", async () => {
    freezeWaits();
    server.neverAnswers = { write: "append_settlement", stores: false };
    await sendHalfFromTheSheet();
    await waitFor(() => expect(server.neverAnswers).toBeNull(), SOON);
    await wait(15_000);
    fireEvent.click(await enabled(/^Sair por enquanto$/));
    await jandiraOwes(/R\$\s64,71$/);
    await wait(60_000);

    await jandiraOwes(/R\$\s129,42$/);
    expect(stored("settlement")).toBe(0);
    await sendHalfFromTheSheet();
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Pagamento registrado"), SOON);
    await jandiraOwes(/R\$\s64,71$/);
    await server.arrivesLate?.();
    expect(stored("settlement")).toBe(1);
  });

  it("keeps the dialog for the other half open while the first half stops waiting, and stores both", async () => {
    freezeWaits();
    server.neverAnswers = { write: "append_settlement", stores: true };
    await sendHalfFromTheSheet();
    await storedAndBroadcast();
    await wait(15_000);
    fireEvent.click(await enabled(/^Sair por enquanto$/));
    fireEvent.click(await enabled(/^Pagar R\$\s64,71$/));
    const dialog = await screen.findByRole("dialog", { name: "Pagar Osvaldo Brito" }, SOON);
    await enabled(/^Copiar Pix de R\$\s64,71$/, dialog);
    await wait(60_000);

    fireEvent.click(await enabled(/^Já paguei de outro jeito$/, dialog));
    expect(await screen.findByRole("dialog", { name: "Pagamento registrado" }, SOON)).toBeInTheDocument();
    expect(stored("settlement")).toBe(2);
    await waitFor(() => expect(screen.queryByText("Você deve")).not.toBeInTheDocument(), SOON);
  });

  it("offers to undo a payment again when the first request never reached the server", async () => {
    await sendHalfFromTheSheet();
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Pagamento registrado"), SOON);
    fireEvent.click(await screen.findByTestId("event-settlement-card", {}, SOON));
    fireEvent.click(await enabled(/^Desfazer pagamento$/));
    const dialog = await screen.findByRole("alertdialog", {}, SOON);
    freezeWaits();
    server.neverAnswers = { write: "append_settlement_void", stores: false };
    fireEvent.click(await enabled(/^Desfazer$/, dialog));
    await waitFor(() => expect(server.neverAnswers).toBeNull(), SOON);
    await wait(60_000);

    fireEvent.click(await enabled(/^Desfazer$/, dialog));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Pagamento desfeito"), SOON);
    await jandiraOwes(/R\$\s129,42$/);
    expect(stored("settlement_void")).toBe(1);
  });
});

describe("a bill whose request never gets an answer", () => {
  it("puts the balance back when a charge never reached the server, and stores the next try once", async () => {
    freezeWaits();
    server.neverAnswers = { write: "append_expense_version", stores: false };
    await fillCharge("47,83");
    fireEvent.click(await enabled(/^Cobrar$/));
    await jandiraOwes(/R\$\s81,59$/);
    await waitFor(() => expect(server.neverAnswers).toBeNull(), SOON);
    await wait(60_000);

    expect(screen.getByTestId("quick-charge-unknown")).toHaveTextContent(/^Não sabemos se foi salvo/);
    expect(stored("expense_version")).toBe(1);
    await jandiraOwes(/R\$\s129,42$/);

    fireEvent.click(await enabled(/^Cobrar$/));
    await waitFor(() => expect(screen.queryByTestId("quick-charge-sheet")).not.toBeInTheDocument(), SOON);
    await jandiraOwes(/R\$\s81,59$/);
    await server.arrivesLate?.();
    expect(stored("expense_version")).toBe(2);
  });

  it("lets the full bill screen save again, and stores the bill once", async () => {
    await fillCharge("83,06");
    fireEvent.click(await enabled(/^Mais opções$/));
    nav.search = new URL(nav.router.push.mock.lastCall?.[0] ?? "", "https://dividimos.test").searchParams;
    cleanup();
    useAppStore.setState({ bootstrapStatus: "ready" });
    render(<NewBillPage />);

    freezeWaits();
    server.neverAnswers = { write: "append_expense_version", stores: false };
    fireEvent.click(await enabled(/^Salvar conta$/));
    await waitFor(() => expect(server.neverAnswers).toBeNull(), SOON);
    await wait(60_000);
    fireEvent.click(await enabled(/^Salvar conta$/));

    await waitFor(
      () => expect(nav.router.replace).toHaveBeenCalledWith(expect.stringMatching(/^\/app\/bill\/.+/)),
      SOON,
    );
    expect(toastError.mock.calls).toEqual([
      ["Não sabemos se a conta foi salva. Toque em Salvar de novo para confirmar."],
    ]);
    await server.arrivesLate?.();
    expect(stored("expense_version")).toBe(2);
  });
});
