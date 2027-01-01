import "fake-indexeddb/auto";
import { createHash } from "node:crypto";
import type fc from "fast-check";
import { vi } from "vitest";
import "@/account/application/connect-contexts";
import { generateSymmetricKeyBytes, importAeadKey } from "@/keys/infrastructure/encryption";
import { fromPgBytea, toPgBytea } from "@/shared/kernel/bytes";
import type { UnlockedAccount } from "@/keys/infrastructure/key-storage";
import { wipeKeystore } from "@/keys/infrastructure/key-database";
import type { SealedGroupLedgerMetadata } from "@/groups/infrastructure/group-metadata-wire";
import { sealExpenseVersion, sealSettlement, type SealedExpenseVersion } from "@/ledger/infrastructure/fact-envelope";
import { foldGroupLedger, type GroupLedgerState } from "@/ledger/domain/fold";
import type { ContentV1, DecryptedFact, MoneyV1 } from "@/ledger/domain/facts";
import { useAppStore } from "@/store/app-store";
import { useKeyStore } from "@/keys/application/keys-store";
import type { ExpenseHeader, ExpensePayload } from "@/ledger/domain/expense-record";
import type { Me, Person } from "@/people/domain/person";
import { rpc } from "@/shared/backend/rpc";
import { readGroup } from "@/groups/application/read-group";
import * as ledgerRefresh from "@/groups/application/read-group";
import { RequestError } from "@/shared/kernel/request-error";
import { fetchDirectoryRows } from "@/keys/application/trusted-keys";
import { currentEpochKey } from "@/keys/application/load-group-keys";
import { epochKey } from "@/keys/application/epoch-keys";
import { wipeLedgerCache } from "@/ledger/infrastructure/ledger-cache";
import { openLedgerFact } from "@/ledger/infrastructure/open-fact";
import { decodeLedgerSince, toCachedFacts } from "@/ledger/infrastructure/ledger-wire";
import { invalidateReadAttempts } from "@/store/read-status";
import { openGroupProfileWire } from "@/groups/application/group-profile";
import type * as SealedGroupProfile from "@/groups/application/group-profile";
import { startNewSession } from "@/shared/backend/session";
import { makeUnlockedAccount } from "@/test/unlocked-account";
import { newEditIntent, type EditIntent } from "@/ledger/application/write-intent";
import { expensePayload, expenseHeader } from "@/test/fixtures";
import { membership } from "@/test/store-fixtures";
import { sealedMetadata } from "@/test/wire-fixtures";
import { moneyV1, contentV1, expenseMetadata } from "@/test/fact-fixtures";

vi.mock("@/shared/backend/rpc", () => ({
  rpc: vi.fn(),
  rpcVoid: vi.fn(),
  getSupabase: vi.fn(),
}));

vi.mock("@/keys/application/trusted-keys", () => ({
  fetchDirectoryRows: vi.fn(),
}));

vi.mock("@/keys/application/load-group-keys", () => ({
  currentEpochKey: vi.fn(),
  requestGroupKeys: vi.fn(async () => undefined),
}));
vi.mock("@/keys/application/epoch-keys", () => ({
  epochKey: vi.fn(),
  pushPreviewEpochKey: vi.fn(() => null),
}));

vi.mock("@/keys/application/rotate-group-key", () => ({
  withCurrentEpoch: (_groupId: string, write: () => Promise<unknown>) => write(),
  rotateGroupIfRequired: vi.fn(async () => false),
}));

vi.mock("@/groups/application/group-profile", async (importOriginal) => ({
  ...(await importOriginal<typeof SealedGroupProfile>()),
  openGroupProfileWire: vi.fn(),
}));

const AT = "2026-11-26T10:00:00.000Z";
const uuid = (kind: number, n: number): string => `${kind}0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const ME_ID = uuid(1, 1);
const OTHER_ID = uuid(1, 2);
const SECOND_ID = uuid(1, 3);
const ME_PROFILE: Person = { id: ME_ID, handle: "eu", name: "Eu", avatarUrl: null, isBot: false };
const OTHER: Person = { id: OTHER_ID, handle: "amigo", name: "Amigo", avatarUrl: null, isBot: false };
const SECOND_PROFILE: Person = { id: SECOND_ID, handle: "outro", name: "Outro", avatarUrl: null, isBot: false };
const ME: Me = { ...ME_PROFILE, email: "eu@example.com", onboarded: true, notificationPreferences: {} };
const SECOND: Me = { ...ME, ...SECOND_PROFILE, email: "outro@example.com" };
type WireFact = Record<string, unknown> & { seq: number };
type StoredVersion = Record<string, unknown> & {
  seq: number;
  expenseId: string;
  versionNo: number;
  contentCt: string;
};
type StoredSettlement = {
  id: string;
  operationId: string;
  seq: number;
  fromKind: "user" | "guest";
  fromId: string;
  toUserId: string;
  authorId: string;
  voidSeq: number | null;
};

type Server = {
  groupId: string;
  lastSeq: number;
  eventSeq: number;
  facts: WireFact[];
  expenses: Map<string, { currentVersionNo: number; status: "active" | "deleted"; versions: StoredVersion[] }>;
  settlements: Map<string, StoredSettlement>;
  rejectIds: Set<string>;
  committedEvents: Set<number>;
};

let epochSecret: CryptoKey;
let accounts: Map<string, UnlockedAccount>;
const notified: number[] = [];
const projectionRefresh = vi.spyOn(ledgerRefresh, "readGroup");

function accountOf(userId: string): UnlockedAccount {
  const account = accounts.get(userId);
  if (account === undefined) throw new Error(`no key fixture for ${userId}`);
  return account;
}

function payloadFor(totalCents: number): ExpensePayload {
  const half = Math.floor(totalCents / 2);
  return expensePayload({
    participants: [
      { kind: "user", userId: ME_ID },
      { kind: "user", userId: OTHER_ID },
    ],
    shares: [totalCents - half, half],
    payers: [{ participantIndex: 0, amountCents: totalCents }],
  });
}

function headerFor(totalCents: number): ExpenseHeader {
  return expenseHeader({ occurredOn: "2026-11-26", title: `Conta ${totalCents}`, totalCents });
}

function peerProfileOf(server: Server, viewerId: string): Person {
  for (const fact of server.facts) {
    if (fact.kind !== "membership" || typeof fact.userId !== "string" || fact.userId === viewerId) continue;
    return fact.userId === SECOND_ID ? SECOND_PROFILE : fact.userId === ME_ID ? ME_PROFILE : OTHER;
  }
  return OTHER;
}

function metadataOf(server: Server, viewerId: string = ME_ID): SealedGroupLedgerMetadata {
  const profiles = [viewerId === SECOND_ID ? SECOND_PROFILE : ME_PROFILE, peerProfileOf(server, viewerId)];
  return sealedMetadata({
    group: { id: server.groupId, creatorId: profiles[0].id, ledgerVersion: server.lastSeq, createdAt: AT },
    members: profiles.map((user) => membership(server.groupId, user, { acceptedAt: AT })),
    lastEventId: server.eventSeq,
    lastActivityAt: AT,
    financialHistorySharedAt: AT,
  });
}

function sha256Hex(pgBytea: string): string {
  return toPgBytea(new Uint8Array(createHash("sha256").update(fromPgBytea(pgBytea)).digest()));
}

function wireFromSealedExpense(sealed: SealedExpenseVersion): { fact: WireFact; stored: StoredVersion } {
  const fields = {
    seq: sealed.seq,
    groupId: sealed.groupId,
    expenseId: sealed.expenseId,
    versionNo: sealed.versionNo,
    authorId: sealed.authorId,
    authorGeneration: sealed.authorGeneration,
    epoch: sealed.epoch,
    schemaVersion: sealed.schemaVersion,
    lifecycle: sealed.lifecycle,
    participantUserIds: sealed.participantUserIds,
    guestIds: sealed.guestIds,
    moneyCt: toPgBytea(sealed.moneyCt),
    contentHash: toPgBytea(sealed.contentHash),
    prevHash: toPgBytea(sealed.prevHash),
    signature: toPgBytea(sealed.signature),
    createdAt: sealed.createdAt,
  };
  return {
    fact: { kind: "expense_version", ...fields },
    stored: { ...fields, contentCt: toPgBytea(sealed.contentCt) },
  };
}

async function sealPeerExpense(input: {
  server: Server;
  expenseId: string;
  totalCents: number;
  authorId: string;
  peerId?: string;
}): Promise<void> {
  const { server, expenseId, totalCents, authorId } = input;
  const peerId = input.peerId ?? (authorId === ME_ID ? OTHER_ID : ME_ID);
  const author = accountOf(authorId);
  const half = Math.floor(totalCents / 2);
  const money: MoneyV1 = moneyV1({
    totalCents,
    participants: [
      { kind: "user", userId: authorId },
      { kind: "user", userId: peerId },
    ],
    shares: [totalCents - half, half],
    payers: [{ participantIndex: 0, amountCents: totalCents }],
  });
  const content: ContentV1 = contentV1(`Conta ${totalCents}`, { occurredOn: "2026-11-26", splitMethod: null });
  const sealed = await sealExpenseVersion({
    metadata: expenseMetadata({
      seq: 0,
      groupId: server.groupId,
      expenseId,
      authorId,
      participantUserIds: [authorId, peerId].sort(),
      createdAt: AT,
    }),
    money,
    content,
    epochKey: epochSecret,
    signingKey: author.signingKey,
    prevHash: new Uint8Array(32),
  });
  const seq = (server.lastSeq += 1);
  server.eventSeq += 1;
  const { fact, stored } = wireFromSealedExpense({ ...sealed, seq });
  server.facts.push(fact);
  server.expenses.set(expenseId, { currentVersionNo: 1, status: "active", versions: [stored] });
}

async function sealPeerSettlement(input: {
  server: Server;
  settlementId: string;
  amountCents: number;
  authorId: string;
  /** A guest's payment goes to whoever records it. */
  guestId?: string;
}): Promise<void> {
  const { server, settlementId, amountCents, authorId, guestId } = input;
  const parties =
    guestId === undefined
      ? { fromKind: "user" as const, fromId: OTHER_ID, toUserId: ME_ID }
      : { fromKind: "guest" as const, fromId: guestId, toUserId: authorId };
  const author = accountOf(authorId);
  const allowOverpay = guestId !== undefined;
  const sealed = await sealSettlement({
    metadata: {
      kind: "settlement",
      seq: 0,
      groupId: server.groupId,
      settlementId,
      operationId: settlementId,
      ...parties,
      authorId,
      authorGeneration: 1,
      epoch: 1,
      schemaVersion: 1,
      createdAt: AT,
    },
    money: { v: 1, amountCents, allowOverpay },
    epochKey: epochSecret,
    signingKey: author.signingKey,
  });
  const seq = (server.lastSeq += 1);
  server.eventSeq += 1;
  server.facts.push({
    ...sealed,
    seq,
    allowOverpay,
    bill: null,
    moneyCt: toPgBytea(sealed.moneyCt),
    signature: toPgBytea(sealed.signature),
  });
  server.settlements.set(settlementId, {
    id: settlementId,
    operationId: settlementId,
    seq,
    ...parties,
    authorId,
    voidSeq: null,
  });
}

async function seedServer(input: {
  groupId: string;
  expenseId: string;
  settlementId?: string;
  memberIds?: readonly [string, string];
}): Promise<Server> {
  const [firstId, secondId] = input.memberIds ?? [ME_ID, OTHER_ID];
  const server: Server = {
    groupId: input.groupId,
    lastSeq: 2,
    eventSeq: 2,
    facts: [
      { kind: "membership", seq: 1, groupId: input.groupId, userId: firstId, change: "accepted", createdAt: AT },
      { kind: "membership", seq: 2, groupId: input.groupId, userId: secondId, change: "accepted", createdAt: AT },
    ],
    expenses: new Map(),
    settlements: new Map(),
    rejectIds: new Set(),
    committedEvents: new Set(),
  };
  await sealPeerExpense({
    server,
    expenseId: input.expenseId,
    totalCents: 10_000,
    authorId: firstId,
    peerId: secondId,
  });
  if (input.settlementId !== undefined) {
    await sealPeerSettlement({ server, settlementId: input.settlementId, amountCents: 2_000, authorId: secondId });
  }
  return server;
}

function handleRpc(server: Server, fn: string, args: Record<string, unknown>, actorId: string): unknown {
  switch (fn) {
    case "get_group_ledger_metadata":
      return metadataOf(server, actorId);
    case "get_ledger_since": {
      const after = args.p_after_seq as number;
      return { facts: server.facts.filter((fact) => fact.seq > after), ledgerVersion: server.lastSeq, hasMore: false };
    }
    case "get_expense_content_versions": {
      const requested = args.p_versions as Array<{ expenseId: string; versionNo: number }>;
      return requested.flatMap(({ expenseId, versionNo }) => {
        const row = server.expenses.get(expenseId)?.versions.find((v) => v.versionNo === versionNo);
        return row === undefined ? [] : [{ expenseId, versionNo, epoch: 1, contentCt: row.contentCt, createdAt: AT }];
      });
    }
    case "get_expense_history":
      return server.expenses.get(args.p_expense_id as string)?.versions ?? [];
    case "get_ledger_expense_context":
      return { groupId: server.groupId, assignmentRoom: null, claimLinks: [] };
    case "get_ledger_settlement_group":
      return { groupId: server.groupId };
    case "append_expense_version": {
      const expenseId = args.p_expense_id as string;
      const versionNo = args.p_version_no as number;
      const lifecycle = args.p_lifecycle as "active" | "deleted";
      if (versionNo === 1) {
        const clientId = args.p_client_id as string;
        if (server.rejectIds.delete(clientId)) throw new RequestError("network");
        const existing = server.expenses.get(expenseId);
        if (existing !== undefined) {
          if (existing.status === "deleted") throw new RequestError("expense_deleted");
          return { expenseId, versionNo: 1, ledgerVersion: existing.versions[0].seq, eventId: null };
        }
      } else {
        const existing = server.expenses.get(expenseId);
        if (existing === undefined) throw new RequestError("expense_not_found");
        if (args.p_expected_version_no !== existing.currentVersionNo || versionNo !== existing.currentVersionNo + 1) {
          throw new RequestError("stale_version");
        }
        if (server.rejectIds.delete(`edit:${expenseId}:${versionNo}`)) throw new RequestError("network");
      }
      const seq = (server.lastSeq += 1);
      const eventId = (server.eventSeq += 1);
      server.committedEvents.add(eventId);
      const contentCt = args.p_content_ct as string;
      const fields = {
        seq,
        groupId: server.groupId,
        expenseId,
        versionNo,
        authorId: actorId,
        authorGeneration: args.p_author_generation as number,
        epoch: args.p_epoch as number,
        schemaVersion: args.p_schema_version as number,
        lifecycle,
        participantUserIds: args.p_participant_user_ids as string[],
        moneyCt: args.p_money_ct as string,
        guestIds: args.p_guest_ids,
        contentHash: sha256Hex(contentCt),
        prevHash: args.p_prev_hash as string,
        signature: args.p_signature as string,
        createdAt: AT,
      };
      server.facts.push({ kind: "expense_version", ...fields });
      const stored: StoredVersion = { ...fields, contentCt };
      const entry = server.expenses.get(expenseId);
      if (entry === undefined) {
        server.expenses.set(expenseId, { currentVersionNo: versionNo, status: lifecycle, versions: [stored] });
      } else {
        entry.currentVersionNo = versionNo;
        entry.status = lifecycle;
        entry.versions.push(stored);
      }
      return { expenseId, versionNo, ledgerVersion: seq, eventId };
    }
    case "append_settlement": {
      const settlementId = args.p_settlement_id as string;
      const operationId = args.p_operation_id as string;
      const existing = [...server.settlements.values()].find((s) => s.operationId === operationId);
      if (existing !== undefined) {
        if (existing.voidSeq !== null) throw new RequestError("settlement_voided");
        return { settlementId: existing.id, ledgerVersion: existing.seq, eventId: null };
      }
      // A write inside `append_corrected_expense_version` sends none: that one checked the ledger already.
      if (args.p_expected_last_seq !== undefined && args.p_expected_last_seq !== server.lastSeq) {
        throw new RequestError("stale_version");
      }
      if (server.rejectIds.delete(operationId)) throw new RequestError("network");
      const seq = (server.lastSeq += 1);
      const eventId = (server.eventSeq += 1);
      server.committedEvents.add(eventId);
      const fromKind = args.p_from_kind as "user" | "guest";
      const fromId = args.p_from_id as string;
      const toUserId = args.p_to_user_id as string;
      server.facts.push({
        kind: "settlement",
        seq,
        groupId: server.groupId,
        settlementId,
        operationId,
        fromKind,
        fromId,
        toUserId,
        authorId: actorId,
        authorGeneration: args.p_author_generation as number,
        epoch: args.p_epoch as number,
        schemaVersion: args.p_schema_version as number,
        moneyCt: args.p_money_ct as string,
        signature: args.p_signature as string,
        allowOverpay: args.p_allow_overpay === true,
        bill: null,
        createdAt: AT,
      });
      server.settlements.set(settlementId, {
        id: settlementId,
        operationId,
        seq,
        fromKind,
        fromId,
        toUserId,
        authorId: actorId,
        voidSeq: null,
      });
      return { settlementId, ledgerVersion: seq, eventId };
    }
    case "append_settlement_void": {
      const settlementId = args.p_settlement_id as string;
      const existing = server.settlements.get(settlementId);
      if (existing === undefined) throw new RequestError("settlement_not_found");
      if (existing.voidSeq !== null) throw new RequestError("settlement_voided");
      if (server.rejectIds.delete(`void:${settlementId}`)) throw new RequestError("network");
      const seq = (server.lastSeq += 1);
      const eventId = (server.eventSeq += 1);
      server.committedEvents.add(eventId);
      existing.voidSeq = seq;
      server.facts.push({
        kind: "settlement_void",
        seq,
        groupId: server.groupId,
        settlementId,
        authorId: actorId,
        authorGeneration: args.p_author_generation as number,
        signature: args.p_signature as string,
        createdAt: AT,
      });
      return { ledgerVersion: seq, eventId };
    }
    case "append_corrected_expense_version":
    case "append_refunded_expense_version": {
      const version = args.p_version as Record<string, unknown>;
      if (server.rejectIds.delete(`${fn}:${version.p_expense_id}`)) throw new RequestError("network");
      if (args.p_expected_last_seq !== server.lastSeq) throw new RequestError("stale_version");
      const corrections = args.p_corrections as (Record<string, unknown> & {
        p_payment: Record<string, unknown> | null;
      })[];
      for (const { p_payment: kept, ...undo } of corrections) {
        handleRpc(server, "append_settlement_void", undo, actorId);
        if (kept !== null) handleRpc(server, "append_settlement", kept, actorId);
      }
      if (fn === "append_refunded_expense_version") {
        handleRpc(server, "append_expense_version", args.p_refund_bill as Record<string, unknown>, actorId);
      }
      return handleRpc(server, "append_expense_version", version, actorId);
    }
    default:
      throw new Error(`unmocked rpc ${fn}`);
  }
}

async function foldServer(server: Server): Promise<GroupLedgerState> {
  const page = decodeLedgerSince({ facts: server.facts, ledgerVersion: server.lastSeq, hasMore: false });
  if (!page.ok) throw new Error("invalid fixture wire page");
  const cached = await toCachedFacts(page.value.facts);
  const opened: DecryptedFact[] = [];
  for (const fact of cached) {
    const decrypted = await openLedgerFact(fact, {
      epochKey: async () => epochSecret,
      authorKey: (userId) => accounts.get(userId)?.identityPublicRaw ?? null,
    });
    if (decrypted === null) throw new Error("fixture fact blocked");
    opened.push(decrypted);
  }
  return foldGroupLedger(server.groupId, opened);
}

function bindServer(
  server: Server,
  options: {
    scheduler?: fc.Scheduler;
    onRpc?: (fn: string) => Promise<void> | void;
    onAnswer?: (fn: string) => void;
    deliverAfter?: (fn: string) => Promise<void> | undefined;
    actorId?: string;
  } = {},
): void {
  vi.mocked(rpc).mockImplementation(async (fn, args, decode) => {
    const record = args ?? {};
    await options.onRpc?.(fn);
    const run = () => {
      const raw = handleRpc(server, fn, record, options.actorId ?? ME_ID);
      const decoded = decode(raw);
      if (!decoded.ok) throw new RequestError("invalid_wire", { cause: `${fn}: ${JSON.stringify(decoded.issue)}` });
      options.onAnswer?.(fn);
      return decoded.value;
    };
    if (options.scheduler === undefined) {
      const answer = run();
      await options.deliverAfter?.(fn);
      return answer;
    }
    let settle: () => unknown;
    try {
      const value = run();
      settle = () => value;
    } catch (error) {
      settle = () => {
        throw error;
      };
    }
    return options.scheduler.schedule(Promise.resolve()).then(settle);
  });
}

function awaitProjectionRefreshes() {
  return Promise.allSettled(
    projectionRefresh.mock.results.flatMap((result) => (result.type === "return" ? [result.value] : [])),
  );
}

async function setupMutationRaceKeys(): Promise<void> {
  epochSecret = await importAeadKey(generateSymmetricKeyBytes());
  const entries = await Promise.all(
    [ME_ID, OTHER_ID, SECOND_ID].map(async (id) => [id, await makeUnlockedAccount(id)] as const),
  );
  accounts = new Map(entries);
}

async function resetMutationRace(): Promise<void> {
  vi.clearAllMocks();
  notified.splice(0);
  startNewSession();
  invalidateReadAttempts();
  useAppStore.getState().reset();
  useKeyStore.getState().reset();
  await Promise.all([...[ME_ID, OTHER_ID, SECOND_ID].map((ownerId) => wipeKeystore(ownerId)), wipeLedgerCache()]);
  vi.mocked(currentEpochKey).mockResolvedValue({ epoch: 1, key: epochSecret });
  vi.mocked(epochKey).mockResolvedValue(epochSecret);
  vi.mocked(openGroupProfileWire).mockResolvedValue({ v: 1, name: "Viagem", avatar: { kind: "initials" } });
  vi.mocked(fetchDirectoryRows).mockImplementation(async (ids) =>
    ids.flatMap((userId) => {
      const account = accounts.get(userId);
      if (account === undefined) return [];
      return [
        {
          userId,
          generation: 1,
          identityPublicKey: toPgBytea(account.identityPublicRaw),
          encryptionPublicKey: toPgBytea(account.encryptionPublicRaw),
          endorsement: null,
          createdAt: AT,
          supersededAt: null,
        },
      ];
    }),
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: { body: string }) => {
      const parsed = JSON.parse(init.body) as { eventId: number };
      notified.push(parsed.eventId);
      return new Response(null, { status: 204 });
    }),
  );
}

function cleanupMutationRace(): void {
  vi.unstubAllGlobals();
  vi.useRealTimers();
}

async function startSession(server: Server, user: Me = ME): Promise<void> {
  startNewSession();
  invalidateReadAttempts();
  useAppStore.getState().reset();
  useAppStore.setState({ me: user });
  useKeyStore.getState().setAccount(accountOf(user.id));
  bindServer(server, { actorId: user.id });
  await readGroup(server.groupId);
}

type Bill = { groupId: string; expenseId: string; server: Server; seq: number };

let openedBills = 0;

async function openBill(): Promise<Bill> {
  openedBills += 1;
  const seq = openedBills;
  projectionRefresh.mockClear();
  const groupId = uuid(2, seq);
  const expenseId = uuid(3, seq);
  const server = await seedServer({ groupId, expenseId });
  await startSession(server);
  return { groupId, expenseId, server, seq };
}

function editTo(
  { groupId, expenseId }: Pick<Bill, "groupId" | "expenseId">,
  totalCents: number,
  expectedVersionNo: number,
): EditIntent {
  return newEditIntent({
    groupId,
    expenseId,
    expectedVersionNo,
    header: headerFor(totalCents),
    payload: payloadFor(totalCents),
  });
}

export type { Bill, Server };
export {
  AT,
  ME,
  ME_ID,
  OTHER_ID,
  SECOND,
  SECOND_ID,
  awaitProjectionRefreshes,
  bindServer,
  cleanupMutationRace,
  editTo,
  foldServer,
  headerFor,
  notified,
  openBill,
  payloadFor,
  projectionRefresh,
  resetMutationRace,
  sealPeerExpense,
  sealPeerSettlement,
  seedServer,
  setupMutationRaceKeys,
  startSession,
  uuid,
};
