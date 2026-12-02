import "fake-indexeddb/auto";
import { createHash } from "node:crypto";
import fc from "fast-check";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { generateSymmetricKeyBytes, importAeadKey } from "@/lib/e2ee/aead";
import { fromPgBytea, toPgBytea } from "@/lib/e2ee/bytes";
import { generateEncryptionKeyPair, importDecryptionKey } from "@/lib/e2ee/hpke";
import { generateIdentityKeyPair, importSigningKey } from "@/lib/e2ee/identity";
import type { UnlockedAccount } from "@/lib/e2ee/keystore";
import { wipeKeystore } from "@/lib/e2ee/keystore";
import { sealExpenseVersion, sealSettlement, type SealedExpenseVersion } from "@/lib/ledger/facts/envelope";
import { balancesOf, foldGroupLedger, type GroupLedgerState } from "@/lib/ledger/facts/fold";
import { settlementsOf } from "@/lib/ledger/facts/projection";
import type { ContentV1, DecryptedFact, MoneyV1 } from "@/lib/ledger/facts/types";
import { useAppStore } from "@/stores/app-store";
import { useKeyStore } from "@/stores/key-store";
import { propertyConfig } from "@/test/property";
import type {
  ExpenseHeader, ExpensePayload, GroupLedgerMetadata, Me, UserProfile,
} from "@/types/ledger";
import { rpc } from "./client";
import { createExpense, deleteExpense, editExpense, restoreExpense } from "./encrypted-expense-mutations";
import { refreshLedgerProjection } from "./encrypted-ledger-refresh";
import * as ledgerRefresh from "./encrypted-ledger-refresh";
import { recordSettlement, voidSettlement } from "./encrypted-settlement-mutations";
import { LedgerError } from "./errors";
import { currentEpochKey, epochKey, fetchDirectoryRows } from "./keys";
import { loadGroupLedger, wipeLedgerCache } from "./ledger-cache";
import { openLedgerFact } from "./ledger-open";
import { optimisticLedgerState } from "./ledger-optimistic";
import { decodeLedgerSince, toCachedFacts } from "./ledger-wire";
import { invalidateReadAttempts } from "./read-attempt";

const auth = vi.hoisted(() => ({ generation: 1 }));

vi.mock("./client", () => ({
  rpc: vi.fn(),
  rpcVoid: vi.fn(),
  getSupabase: vi.fn(),
  getAuthGeneration: () => auth.generation,
}));

vi.mock("./keys", () => ({
  currentEpochKey: vi.fn(),
  epochKey: vi.fn(),
  fetchDirectoryRows: vi.fn(),
  requestKeyringSync: vi.fn(async () => undefined),
  withCurrentEpoch: (_groupId: string, write: () => Promise<unknown>) => write(),
}));

const AT = "2026-11-26T10:00:00.000Z";
const uuid = (kind: number, n: number): string =>
  `${kind}0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const ME_ID = uuid(1, 1);
const OTHER_ID = uuid(1, 2);
const SECOND_ID = uuid(1, 3);
const ME_PROFILE: UserProfile = { id: ME_ID, handle: "eu", name: "Eu", avatarUrl: null, isBot: false };
const OTHER: UserProfile = { id: OTHER_ID, handle: "amigo", name: "Amigo", avatarUrl: null, isBot: false };
const SECOND_PROFILE: UserProfile = { id: SECOND_ID, handle: "outro", name: "Outro", avatarUrl: null, isBot: false };
const ME: Me = { ...ME_PROFILE, email: "eu@example.com", pixKeyType: null, pixKeyHint: null, onboarded: true, notificationPreferences: {} };
const SECOND: Me = { ...ME, ...SECOND_PROFILE, email: "outro@example.com" };
type WireFact = Record<string, unknown> & { seq: number };
type StoredVersion = Record<string, unknown> & {
  seq: number; expenseId: string; versionNo: number; contentCt: string;
};
type StoredSettlement = {
  id: string; operationId: string; seq: number; fromKind: "user" | "guest";
  fromId: string; toUserId: string; authorId: string; voidSeq: number | null;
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

let runSeq = 0;
let epochSecret: CryptoKey;
let accounts: Map<string, UnlockedAccount>;
const notified: number[] = [];
const projectionRefresh = vi.spyOn(ledgerRefresh, "refreshLedgerProjection");

function accountOf(userId: string): UnlockedAccount {
  const account = accounts.get(userId);
  if (account === undefined) throw new Error(`no key fixture for ${userId}`);
  return account;
}

async function makeAccount(userId: string): Promise<UnlockedAccount> {
  const [identity, encryption] = await Promise.all([generateIdentityKeyPair(), generateEncryptionKeyPair()]);
  return {
    userId,
    generation: 1,
    identityPublicRaw: identity.publicRaw,
    encryptionPublicRaw: encryption.publicRaw,
    signingKey: await importSigningKey(identity.privatePkcs8),
    decryptionKey: await importDecryptionKey(encryption.privatePkcs8),
    selfDataKey: await importAeadKey(generateSymmetricKeyBytes()),
    receiptDigestKey: generateSymmetricKeyBytes(),
  };
}

function payloadFor(totalCents: number): ExpensePayload {
  const half = Math.floor(totalCents / 2);
  return {
    items: [],
    participants: [{ kind: "user", userId: ME_ID }, { kind: "user", userId: OTHER_ID }],
    shares: [totalCents - half, half],
    payers: [{ participantIndex: 0, amountCents: totalCents }],
    itemAssignments: null,
  };
}

function headerFor(totalCents: number): ExpenseHeader {
  return {
    occurredOn: "2026-11-26", title: `Conta ${totalCents}`, merchantName: null, expenseType: "single_amount",
    totalCents, serviceFeeBasisPoints: 0, fixedFeeCents: 0,
  };
}

function peerProfileOf(server: Server, viewerId: string): UserProfile {
  for (const fact of server.facts) {
    if (fact.kind !== "membership" || typeof fact.userId !== "string" || fact.userId === viewerId) continue;
    return fact.userId === SECOND_ID ? SECOND_PROFILE : fact.userId === ME_ID ? ME_PROFILE : OTHER;
  }
  return OTHER;
}

function metadataOf(server: Server, viewerId: string = ME_ID): GroupLedgerMetadata {
  const profiles = [viewerId === SECOND_ID ? SECOND_PROFILE : ME_PROFILE, peerProfileOf(server, viewerId)];
  return {
    group: {
      id: server.groupId, kind: "group", name: "Viagem", creatorId: profiles[0].id, dmUserA: null, dmUserB: null,
      ledgerVersion: server.lastSeq, createdAt: AT,
    },
    dmCounterparty: null,
    dmState: "normal",
    members: profiles.map((user) => ({
      groupId: server.groupId, userId: user.id, status: "accepted", invitedBy: null, acceptedAt: AT, user,
    })),
    lastEventId: server.eventSeq, unreadCount: 0, lastMessage: null, lastActivityAt: AT, archivedAt: null,
    financialHistorySharedAt: AT, formerMembers: [], avatar: { kind: "initials" },
  };
}

function sha256Hex(pgBytea: string): string {
  return toPgBytea(new Uint8Array(createHash("sha256").update(fromPgBytea(pgBytea)).digest()));
}

function wireFromSealedExpense(sealed: SealedExpenseVersion): { fact: WireFact; stored: StoredVersion } {
  const fields = {
    seq: sealed.seq, groupId: sealed.groupId, expenseId: sealed.expenseId, versionNo: sealed.versionNo,
    authorId: sealed.authorId, authorGeneration: sealed.authorGeneration, epoch: sealed.epoch,
    schemaVersion: sealed.schemaVersion, lifecycle: sealed.lifecycle, participantUserIds: sealed.participantUserIds,
    guestIds: sealed.guestIds,
    moneyCt: toPgBytea(sealed.moneyCt), contentHash: toPgBytea(sealed.contentHash),
    prevHash: toPgBytea(sealed.prevHash), signature: toPgBytea(sealed.signature), createdAt: sealed.createdAt,
  };
  return {
    fact: { kind: "expense_version", ...fields },
    stored: { ...fields, contentCt: toPgBytea(sealed.contentCt) },
  };
}

async function sealPeerExpense(input: {
  server: Server; expenseId: string; totalCents: number; authorId: string; peerId?: string;
}): Promise<void> {
  const { server, expenseId, totalCents, authorId } = input;
  const peerId = input.peerId ?? (authorId === ME_ID ? OTHER_ID : ME_ID);
  const author = accountOf(authorId);
  const half = Math.floor(totalCents / 2);
  const money: MoneyV1 = {
    v: 1, expenseType: "single_amount", totalCents,
    participants: [{ kind: "user", userId: authorId }, { kind: "user", userId: peerId }],
    shares: [totalCents - half, half], payers: [{ participantIndex: 0, amountCents: totalCents }],
    assignmentRoomId: null,
  };
  const content: ContentV1 = {
    v: 1, title: `Conta ${totalCents}`, merchantName: null, occurredOn: "2026-11-26",
    serviceFeeBasisPoints: 0, fixedFeeCents: 0, items: [], itemAssignments: null, splitMethod: null,
  };
  const sealed = await sealExpenseVersion({
    metadata: {
      kind: "expense_version", seq: 0, groupId: server.groupId, expenseId, versionNo: 1, authorId,
      authorGeneration: 1, epoch: 1, schemaVersion: 1, lifecycle: "active",
      participantUserIds: [authorId, peerId].sort(), guestIds: [], createdAt: AT,
    },
    money, content, epochKey: epochSecret, signingKey: author.signingKey, prevHash: new Uint8Array(32),
  });
  const seq = (server.lastSeq += 1);
  server.eventSeq += 1;
  const { fact, stored } = wireFromSealedExpense({ ...sealed, seq });
  server.facts.push(fact);
  server.expenses.set(expenseId, { currentVersionNo: 1, status: "active", versions: [stored] });
}

async function sealPeerSettlement(input: {
  server: Server; settlementId: string; amountCents: number; authorId: string;
}): Promise<void> {
  const { server, settlementId, amountCents, authorId } = input;
  const author = accountOf(authorId);
  const sealed = await sealSettlement({
    metadata: {
      kind: "settlement", seq: 0, groupId: server.groupId, settlementId, operationId: settlementId,
      fromKind: "user", fromId: OTHER_ID, toUserId: ME_ID, authorId, authorGeneration: 1, epoch: 1,
      schemaVersion: 1, createdAt: AT,
    },
    money: { v: 1, amountCents, allowOverpay: false }, epochKey: epochSecret, signingKey: author.signingKey,
  });
  const seq = (server.lastSeq += 1);
  server.eventSeq += 1;
  server.facts.push({
    ...sealed, seq, allowOverpay: false, moneyCt: toPgBytea(sealed.moneyCt), signature: toPgBytea(sealed.signature),
  });
  server.settlements.set(settlementId, {
    id: settlementId, operationId: settlementId, seq, fromKind: "user", fromId: OTHER_ID,
    toUserId: ME_ID, authorId, voidSeq: null,
  });
}

async function seedServer(input: {
  groupId: string; expenseId: string; settlementId?: string; memberIds?: readonly [string, string];
}): Promise<Server> {
  const [firstId, secondId] = input.memberIds ?? [ME_ID, OTHER_ID];
  const server: Server = {
    groupId: input.groupId, lastSeq: 2, eventSeq: 2,
    facts: [
      { kind: "membership", seq: 1, groupId: input.groupId, userId: firstId, change: "accepted", createdAt: AT },
      { kind: "membership", seq: 2, groupId: input.groupId, userId: secondId, change: "accepted", createdAt: AT },
    ],
    expenses: new Map(), settlements: new Map(), rejectIds: new Set(),
    committedEvents: new Set(),
  };
  await sealPeerExpense({ server, expenseId: input.expenseId, totalCents: 10_000, authorId: firstId, peerId: secondId });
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
        if (server.rejectIds.delete(clientId)) throw new LedgerError("network");
        const existing = server.expenses.get(expenseId);
        if (existing !== undefined) {
          if (existing.status === "deleted") throw new LedgerError("expense_deleted");
          return { expenseId, versionNo: 1, ledgerVersion: existing.versions[0].seq, eventId: null };
        }
      } else {
        const existing = server.expenses.get(expenseId);
        if (existing === undefined) throw new LedgerError("expense_not_found");
        if (args.p_expected_version_no !== existing.currentVersionNo || versionNo !== existing.currentVersionNo + 1) {
          throw new LedgerError("stale_version");
        }
        if (server.rejectIds.delete(`edit:${expenseId}:${versionNo}`)) throw new LedgerError("network");
      }
      const seq = (server.lastSeq += 1);
      const eventId = (server.eventSeq += 1);
      server.committedEvents.add(eventId);
      const contentCt = args.p_content_ct as string;
      const fields = {
        seq, groupId: server.groupId, expenseId, versionNo, authorId: actorId,
        authorGeneration: args.p_author_generation as number, epoch: args.p_epoch as number,
        schemaVersion: args.p_schema_version as number, lifecycle,
        participantUserIds: args.p_participant_user_ids as string[], moneyCt: args.p_money_ct as string,
        guestIds: args.p_guest_ids,
        contentHash: sha256Hex(contentCt), prevHash: args.p_prev_hash as string,
        signature: args.p_signature as string, createdAt: AT,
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
        if (existing.voidSeq !== null) throw new LedgerError("settlement_voided");
        return { settlementId: existing.id, ledgerVersion: existing.seq, eventId: null };
      }
      if (server.rejectIds.delete(operationId)) throw new LedgerError("network");
      const seq = (server.lastSeq += 1);
      const eventId = (server.eventSeq += 1);
      server.committedEvents.add(eventId);
      const fromKind = args.p_from_kind as "user" | "guest";
      const fromId = args.p_from_id as string;
      const toUserId = args.p_to_user_id as string;
      server.facts.push({
        kind: "settlement", seq, groupId: server.groupId, settlementId, operationId, fromKind, fromId, toUserId,
        authorId: actorId, authorGeneration: args.p_author_generation as number, epoch: args.p_epoch as number,
        schemaVersion: args.p_schema_version as number, moneyCt: args.p_money_ct as string,
        signature: args.p_signature as string, allowOverpay: args.p_allow_overpay === true, createdAt: AT,
      });
      server.settlements.set(settlementId, {
        id: settlementId, operationId, seq, fromKind, fromId, toUserId, authorId: actorId, voidSeq: null,
      });
      return { settlementId, ledgerVersion: seq, eventId };
    }
    case "append_settlement_void": {
      const settlementId = args.p_settlement_id as string;
      const existing = server.settlements.get(settlementId);
      if (existing === undefined) throw new LedgerError("settlement_not_found");
      if (existing.voidSeq !== null) throw new LedgerError("settlement_voided");
      if (server.rejectIds.delete(`void:${settlementId}`)) throw new LedgerError("network");
      const seq = (server.lastSeq += 1);
      const eventId = (server.eventSeq += 1);
      server.committedEvents.add(eventId);
      existing.voidSeq = seq;
      server.facts.push({
        kind: "settlement_void", seq, groupId: server.groupId, settlementId, authorId: actorId,
        authorGeneration: args.p_author_generation as number, signature: args.p_signature as string, createdAt: AT,
      });
      return { ledgerVersion: seq, eventId };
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
  options: { scheduler?: fc.Scheduler; onRpc?: (fn: string) => Promise<void> | void; actorId?: string } = {},
): void {
  vi.mocked(rpc).mockImplementation(async (fn, args, decode) => {
    const record = args ?? {};
    await options.onRpc?.(fn);
    const run = () => {
      const raw = handleRpc(server, fn, record, options.actorId ?? ME_ID);
      const decoded = decode(raw);
      if (!decoded.ok) throw new LedgerError("invalid_wire", { cause: `${fn}: ${JSON.stringify(decoded.issue)}` });
      return decoded.value;
    };
    if (options.scheduler === undefined) return run();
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
  return Promise.allSettled(projectionRefresh.mock.results.flatMap((result) => result.type === "return" ? [result.value] : []));
}

type Operation =
  | { kind: "create"; totalCents: number; reject: boolean }
  | { kind: "edit"; totalCents: number; stale: boolean }
  | { kind: "delete" }
  | { kind: "settle"; amountCents: number; reject: boolean }
  | { kind: "void"; reject: boolean }
  | { kind: "realtime"; totalCents: number };

const operation: fc.Arbitrary<Operation> = fc.oneof(
  fc.record({ kind: fc.constant("create" as const), totalCents: fc.integer({ min: 2, max: 100_000 }), reject: fc.boolean() }),
  fc.record({ kind: fc.constant("edit" as const), totalCents: fc.integer({ min: 2, max: 100_000 }), stale: fc.boolean() }),
  fc.record({ kind: fc.constant("delete" as const) }),
  fc.record({ kind: fc.constant("settle" as const), amountCents: fc.integer({ min: 1, max: 5_000 }), reject: fc.boolean() }),
  fc.record({ kind: fc.constant("void" as const), reject: fc.boolean() }),
  fc.record({ kind: fc.constant("realtime" as const), totalCents: fc.integer({ min: 2, max: 100_000 }) }),
);

beforeAll(async () => {
  epochSecret = await importAeadKey(generateSymmetricKeyBytes());
  const entries = await Promise.all([ME_ID, OTHER_ID, SECOND_ID].map(async (id) => [id, await makeAccount(id)] as const));
  accounts = new Map(entries);
});

beforeEach(async () => {
  vi.clearAllMocks();
  notified.splice(0);
  auth.generation += 1;
  invalidateReadAttempts();
  useAppStore.getState().reset();
  useKeyStore.getState().reset();
  await Promise.all([wipeKeystore(), wipeLedgerCache()]);
  vi.mocked(currentEpochKey).mockResolvedValue({ epoch: 1, key: epochSecret });
  vi.mocked(epochKey).mockResolvedValue(epochSecret);
  vi.mocked(fetchDirectoryRows).mockImplementation(async (ids) =>
    ids.flatMap((userId) => {
      const account = accounts.get(userId);
      if (account === undefined) return [];
      return [{
        userId, generation: 1, identityPublicKey: toPgBytea(account.identityPublicRaw),
        encryptionPublicKey: toPgBytea(account.encryptionPublicRaw), endorsement: null, createdAt: AT, supersededAt: null,
      }];
    }),
  );
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: { body: string }) => {
    const parsed = JSON.parse(init.body) as { eventId: number };
    notified.push(parsed.eventId);
    return new Response(null, { status: 204 });
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function startSession(server: Server, user: Me = ME): Promise<void> {
  auth.generation += 1;
  invalidateReadAttempts();
  useAppStore.getState().reset();
  useAppStore.setState({ me: user });
  useKeyStore.getState().setAccount(accountOf(user.id));
  bindServer(server, { actorId: user.id });
  await refreshLedgerProjection(server.groupId);
}

describe("encrypted mutations under interleaved responses", () => {
  it("converges on the folded ledger across creates, edits, deletes, settlements, voids, rejections and realtime", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.scheduler(),
        fc.array(operation, { minLength: 2, maxLength: 5 }),
        async (scheduler, operations) => {
          runSeq += 1;
          notified.splice(0);
          projectionRefresh.mockClear();
          const groupId = uuid(2, runSeq);
          const expenseId = uuid(3, runSeq);
          const settlementId = uuid(4, runSeq);
          const server = await seedServer({ groupId, expenseId, settlementId });
          await startSession(server);
          bindServer(server, { scheduler });

          const inFlight = operations.map((next, index) => {
            const extraSeq = runSeq * 10 + index;
            switch (next.kind) {
              case "create": {
                const clientId = uuid(5, extraSeq);
                if (next.reject) server.rejectIds.add(clientId);
                return createExpense({ groupId, clientId, header: headerFor(next.totalCents), payload: payloadFor(next.totalCents) })
                  .catch(() => undefined);
              }
              case "edit": {
                const shown = useAppStore.getState().expenses[expenseId]?.versionNo ?? 1;
                return editExpense({
                  expenseId, expectedVersionNo: next.stale ? shown - 1 : shown,
                  header: headerFor(next.totalCents), payload: payloadFor(next.totalCents),
                }).catch(() => undefined);
              }
              case "delete":
                return deleteExpense(expenseId).catch(() => undefined);
              case "settle": {
                const operationId = uuid(6, extraSeq);
                if (next.reject) server.rejectIds.add(operationId);
                return recordSettlement({
                  groupId, operationId, fromUserId: OTHER_ID, toUserId: ME_ID, amountCents: next.amountCents,
                }).catch(() => undefined);
              }
              case "void":
                if (next.reject) server.rejectIds.add(`void:${settlementId}`);
                return voidSettlement(groupId, settlementId).catch(() => undefined);
              case "realtime":
                return scheduler.schedule(Promise.resolve()).then(async () => {
                  await sealPeerExpense({
                    server, expenseId: uuid(7, extraSeq), totalCents: next.totalCents, authorId: OTHER_ID,
                  });
                  await refreshLedgerProjection(groupId).catch(() => undefined);
                });
            }
          });

          await scheduler.waitFor(Promise.all(inFlight));
          await scheduler.waitFor(awaitProjectionRefreshes());

          const expected = await foldServer(server);
          const stored = useAppStore.getState().groups[groupId];
          expect(stored?.balances).toEqual(balancesOf(expected));
          expect(stored?.balances.reduce((sum, row) => sum + row.netCents, 0)).toBe(0);
          expect(stored?.balances.every((row) => Number.isInteger(row.netCents) && row.netCents !== 0)).toBe(true);
          expect(stored?.settlements.map(({ id, amountCents }) => ({ id, amountCents }))).toEqual(
            settlementsOf(expected).filter(({ status }) => status === "confirmed").map(({ id, amountCents }) => ({ id, amountCents })),
          );
          expect(useAppStore.getState().ledgerRead[groupId]).toEqual({ kind: "ready", lastSeq: expected.lastSeq });
          expect(optimisticLedgerState(expected)).toBe(expected);
          expect(notified.every((id) => server.committedEvents.has(id))).toBe(true);
        },
      ),
      propertyConfig(60),
    );
  });

  it("retains an overpay settlement after an accepted ack, rolls back its overlay and reports fact_rejected", async () => {
    runSeq += 1;
    const groupId = uuid(2, runSeq);
    const expenseId = uuid(3, runSeq);
    const rivalId = uuid(4, runSeq);
    const server = await seedServer({ groupId, expenseId });
    await startSession(server);
    let injected = false;
    bindServer(server, {
      onRpc: async (fn) => {
        if (fn === "append_settlement" && !injected) {
          injected = true;
          await sealPeerSettlement({ server, settlementId: rivalId, amountCents: 5_000, authorId: OTHER_ID });
        }
      },
    });

    const operationId = uuid(6, runSeq);
    await expect(recordSettlement({
      groupId, operationId, fromUserId: OTHER_ID, toUserId: ME_ID, amountCents: 5_000,
    })).rejects.toMatchObject({ code: "fact_rejected", cause: "settlement_overpay" });
    await awaitProjectionRefreshes();

    const cached = await loadGroupLedger(groupId);
    expect(cached?.state.settlements.get(operationId)).toMatchObject({ valid: false, reason: "settlement_overpay" });
    expect(useAppStore.getState().groups[groupId]?.balances).toEqual([]);
    expect(useAppStore.getState().groups[groupId]?.settlements.map(({ id }) => id)).toEqual([rivalId]);
    expect(notified).toEqual([]);
  });

  it("retains an invalid expense edit after an accepted ack, rolls back its overlay and reports fact_rejected", async () => {
    runSeq += 1;
    const groupId = uuid(2, runSeq);
    const expenseId = uuid(3, runSeq);
    const server = await seedServer({ groupId, expenseId });
    await startSession(server);
    let departed = false;
    bindServer(server, {
      onRpc: (fn) => {
        if (fn === "append_expense_version" && !departed) {
          departed = true;
          server.facts.push({ kind: "membership", seq: (server.lastSeq += 1), groupId, userId: OTHER_ID, change: "departed", createdAt: AT });
        }
      },
    });

    await expect(editExpense({
      expenseId, expectedVersionNo: 1, header: headerFor(20_000), payload: payloadFor(20_000),
    })).rejects.toMatchObject({ code: "fact_rejected", cause: "departed_member_net_change" });
    await awaitProjectionRefreshes();

    const cached = await loadGroupLedger(groupId);
    expect(cached?.state.expenses.get(expenseId)?.versions).toMatchObject([
      { versionNo: 1, valid: true, reason: null },
      { versionNo: 2, valid: false, reason: "departed_member_net_change" },
    ]);
    expect(useAppStore.getState().groups[groupId]?.balances).toEqual(balancesOf(await foldServer(server)));
    expect(useAppStore.getState().expenseHealth[expenseId]?.invalidLatest).toBe(true);
    expect(notified).toEqual([]);
  });

  it("isolates a second auth generation from pending overlays and delayed reads of an earlier session", async () => {
    runSeq += 1;
    const groupA = uuid(2, runSeq * 2);
    const groupB = uuid(2, runSeq * 2 + 1);
    const serverA = await seedServer({ groupId: groupA, expenseId: uuid(3, runSeq * 2) });
    const serverB = await seedServer({ groupId: groupB, expenseId: uuid(3, runSeq * 2 + 1), memberIds: [SECOND_ID, ME_ID] });
    await startSession(serverA, ME);

    const delayedAppend = Promise.withResolvers<void>();
    const delayedRead = Promise.withResolvers<void>();
    const appendReached = Promise.withResolvers<void>();
    const readReached = Promise.withResolvers<void>();
    let holdingAppend = false;
    bindServer(serverA, {
      onRpc: async (fn) => {
        if (fn === "append_settlement") {
          holdingAppend = true;
          appendReached.resolve();
          await delayedAppend.promise;
        }
        if (fn === "get_ledger_since" && holdingAppend) {
          readReached.resolve();
          await delayedRead.promise;
        }
      },
    });

    const staleWrite = recordSettlement({
      groupId: groupA, operationId: uuid(6, runSeq), fromUserId: OTHER_ID, toUserId: ME_ID, amountCents: 1_000,
    });
    await appendReached.promise;
    const staleRefresh = refreshLedgerProjection(groupA);
    await readReached.promise;

    await startSession(serverB, SECOND);
    const secondSnapshot = useAppStore.getState().groups[groupB];
    delayedAppend.resolve();
    delayedRead.resolve();

    await expect(staleWrite).rejects.toMatchObject({ code: "unauthenticated" });
    await staleRefresh.catch(() => undefined);
    expect(useAppStore.getState().me?.id).toBe(SECOND_ID);
    expect(useAppStore.getState().groups[groupA]).toBeUndefined();
    expect(useAppStore.getState().groups[groupB]).toEqual(secondSnapshot);
    expect(notified).toEqual([]);
  });

  it("refuses an edit sent against a pending optimistic version and lands it once that version confirms", async () => {
    runSeq += 1;
    const groupId = uuid(2, runSeq);
    const expenseId = uuid(3, runSeq);
    const server = await seedServer({ groupId, expenseId });
    await startSession(server);
    const held = Promise.withResolvers<void>();
    let holding = true;
    bindServer(server, {
      actorId: ME_ID,
      onRpc: async (fn) => {
        if (fn === "append_expense_version" && holding) {
          holding = false;
          await held.promise;
        }
      },
    });

    const pending = editExpense({ expenseId, expectedVersionNo: 1, header: headerFor(20_000), payload: payloadFor(20_000) });
    await vi.waitUntil(() => useAppStore.getState().expenses[expenseId]?.versionNo === 2);
    await expect(
      editExpense({ expenseId, expectedVersionNo: 2, header: headerFor(30_000), payload: payloadFor(30_000) }),
    ).rejects.toMatchObject({ code: "stale_version" });

    held.resolve();
    await expect(pending).resolves.toMatchObject({ versionNo: 2 });
    await expect(
      editExpense({ expenseId, expectedVersionNo: 2, header: headerFor(30_000), payload: payloadFor(30_000) }),
    ).resolves.toMatchObject({ versionNo: 3 });

    await awaitProjectionRefreshes();
    const expected = await foldServer(server);
    expect(useAppStore.getState().groups[groupId]?.balances).toEqual(balancesOf(expected));
    expect(useAppStore.getState().expenses[expenseId]).toMatchObject({ versionNo: 3, totalCents: 30_000 });
    expect(optimisticLedgerState(expected)).toBe(expected);
  });

  it("binds an injected network failure to the edit that reaches the wire", async () => {
    runSeq += 1;
    const groupId = uuid(2, runSeq);
    const expenseId = uuid(3, runSeq);
    const server = await seedServer({ groupId, expenseId });
    await startSession(server);
    bindServer(server, { actorId: ME_ID });

    await expect(
      editExpense({ expenseId, expectedVersionNo: 1, header: headerFor(20_000), payload: payloadFor(20_000) }),
    ).resolves.toMatchObject({ versionNo: 2 });

    server.rejectIds.add(`edit:${expenseId}:3`);
    await expect(
      editExpense({ expenseId, expectedVersionNo: 2, header: headerFor(30_000), payload: payloadFor(30_000) }),
    ).rejects.toMatchObject({ code: "network" });
    await expect(
      editExpense({ expenseId, expectedVersionNo: 2, header: headerFor(30_000), payload: payloadFor(30_000) }),
    ).resolves.toMatchObject({ versionNo: 3 });

    await awaitProjectionRefreshes();
    const expected = await foldServer(server);
    expect(useAppStore.getState().groups[groupId]?.balances).toEqual(balancesOf(expected));
    expect(server.expenses.get(expenseId)?.versions).toHaveLength(3);
    expect(notified.every((id) => server.committedEvents.has(id))).toBe(true);
  });

  it("keeps a failed write's reconcile retries in the session that started them", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    runSeq += 1;
    const groupId = uuid(2, runSeq);
    const expenseId = uuid(3, runSeq);
    const server = await seedServer({ groupId, expenseId, memberIds: [ME_ID, SECOND_ID] });
    await startSession(server, ME);

    let reconcileReads = 0;
    bindServer(server, {
      actorId: ME_ID,
      onRpc: (fn) => {
        if (fn === "get_group_ledger_metadata") {
          reconcileReads += 1;
          throw new LedgerError("network");
        }
      },
    });
    const operationId = uuid(6, runSeq);
    server.rejectIds.add(operationId);
    await expect(recordSettlement({
      groupId, operationId, fromUserId: SECOND_ID, toUserId: ME_ID, amountCents: 1_000,
    })).rejects.toMatchObject({ code: "network" });
    expect(reconcileReads).toBe(1);

    await startSession(server, SECOND);
    const loadedBySecond = useAppStore.getState().groups[groupId];
    expect(loadedBySecond?.balances).toEqual(balancesOf(await foldServer(server)));
    vi.mocked(rpc).mockClear();

    await vi.advanceTimersByTimeAsync(60_000);
    expect(vi.mocked(rpc).mock.calls).toHaveLength(0);
    expect(useAppStore.getState().groups[groupId]).toBe(loadedBySecond);
  });

  it("removes only a refused create's overlay and keeps the confirmed expenses", async () => {
    runSeq += 1;
    const groupId = uuid(2, runSeq);
    const expenseId = uuid(3, runSeq);
    const draftId = uuid(5, runSeq);
    const server = await seedServer({ groupId, expenseId });
    await startSession(server);
    server.rejectIds.add(draftId);

    await expect(
      createExpense({ groupId, clientId: draftId, header: headerFor(20_000), payload: payloadFor(20_000) }),
    ).rejects.toMatchObject({ code: "network" });

    await awaitProjectionRefreshes();
    const expected = await foldServer(server);
    expect(useAppStore.getState().expenses[draftId]).toBeUndefined();
    expect(useAppStore.getState().expenses[expenseId]).toMatchObject({ versionNo: 1 });
    expect(useAppStore.getState().groups[groupId]?.balances).toEqual(balancesOf(expected));
    expect(optimisticLedgerState(expected)).toBe(expected);
  });

  it("keeps a newer retry's overlay when an earlier attempt with the same client id is refused", async () => {
    runSeq += 1;
    const groupId = uuid(2, runSeq);
    const expenseId = uuid(3, runSeq);
    const draftId = uuid(5, runSeq);
    const server = await seedServer({ groupId, expenseId });
    await startSession(server);
    const firstHeld = Promise.withResolvers<void>();
    const secondHeld = Promise.withResolvers<void>();
    let attempts = 0;
    bindServer(server, {
      actorId: ME_ID,
      onRpc: async (fn) => {
        if (fn !== "append_expense_version") return;
        attempts += 1;
        if (attempts === 1) {
          await firstHeld.promise;
          throw new LedgerError("network");
        }
        await secondHeld.promise;
      },
    });

    const first = createExpense({ groupId, clientId: draftId, header: headerFor(20_000), payload: payloadFor(20_000) });
    await vi.waitUntil(() => attempts === 1);
    const retry = createExpense({ groupId, clientId: draftId, header: headerFor(30_000), payload: payloadFor(30_000) });
    await vi.waitUntil(() => attempts === 2);

    firstHeld.resolve();
    await expect(first).rejects.toMatchObject({ code: "network" });
    await vi.waitUntil(() => useAppStore.getState().expenses[draftId]?.totalCents === 30_000);
    secondHeld.resolve();
    await expect(retry).resolves.toMatchObject({ versionNo: 1 });

    await awaitProjectionRefreshes();
    const expected = await foldServer(server);
    expect(useAppStore.getState().expenses[draftId]).toMatchObject({ versionNo: 1, totalCents: 30_000 });
    expect(optimisticLedgerState(expected)).toBe(expected);
  });

  it("keeps a projection published mid-flight when a refused create rolls back", async () => {
    runSeq += 1;
    const groupId = uuid(2, runSeq);
    const expenseId = uuid(3, runSeq);
    const draftId = uuid(5, runSeq);
    const peerId = uuid(6, runSeq);
    const server = await seedServer({ groupId, expenseId });
    await startSession(server);
    const held = Promise.withResolvers<void>();
    let holdNext = true;
    bindServer(server, {
      actorId: ME_ID,
      onRpc: async (fn) => {
        if (fn !== "append_expense_version" || !holdNext) return;
        holdNext = false;
        await held.promise;
        throw new LedgerError("network");
      },
    });

    const refused = createExpense({ groupId, clientId: draftId, header: headerFor(20_000), payload: payloadFor(20_000) });
    await vi.waitUntil(() => !holdNext);
    await expect(
      createExpense({ groupId, clientId: peerId, header: headerFor(40_000), payload: payloadFor(40_000) }),
    ).resolves.toMatchObject({ versionNo: 1 });
    await awaitProjectionRefreshes();

    held.resolve();
    await expect(refused).rejects.toMatchObject({ code: "network" });
    await awaitProjectionRefreshes();
    const expected = await foldServer(server);
    expect(useAppStore.getState().expenses[draftId]).toBeUndefined();
    expect(useAppStore.getState().expenses[peerId]).toMatchObject({ versionNo: 1, totalCents: 40_000 });
    expect(useAppStore.getState().expenses[expenseId]).toMatchObject({ versionNo: 1 });
    expect(useAppStore.getState().groups[groupId]?.balances).toEqual(balancesOf(expected));
    expect(optimisticLedgerState(expected)).toBe(expected);
  });

  it("flips status and balances on delete and restore", async () => {
    runSeq += 1;
    const groupId = uuid(2, runSeq);
    const expenseId = uuid(3, runSeq);
    const server = await seedServer({ groupId, expenseId });
    await startSession(server);
    const confirmed = await foldServer(server);
    expect(useAppStore.getState().groups[groupId]?.balances).toEqual(balancesOf(confirmed));

    await deleteExpense(expenseId);
    await awaitProjectionRefreshes();
    expect(useAppStore.getState().expenses[expenseId]?.status).toBe("deleted");
    const deletedBalances = useAppStore.getState().groups[groupId]?.balances;
    expect(deletedBalances).toEqual(balancesOf(await foldServer(server)));
    expect(deletedBalances).not.toEqual(balancesOf(confirmed));

    await restoreExpense(expenseId);
    await awaitProjectionRefreshes();
    expect(useAppStore.getState().expenses[expenseId]?.status).toBe("active");
    expect(useAppStore.getState().groups[groupId]?.balances).toEqual(balancesOf(confirmed));
  });

  it("shows a pending delete as deleted with recomputed balances and attributes the confirmed delete to the viewer", async () => {
    runSeq += 1;
    const groupId = uuid(2, runSeq);
    const expenseId = uuid(3, runSeq);
    const server = await seedServer({ groupId, expenseId });
    await startSession(server);
    const held = Promise.withResolvers<void>();
    let holdNext = true;
    bindServer(server, {
      actorId: ME_ID,
      onRpc: async (fn) => {
        if (fn !== "append_expense_version" || !holdNext) return;
        holdNext = false;
        await held.promise;
      },
    });

    const pending = deleteExpense(expenseId);
    await vi.waitUntil(() => useAppStore.getState().expenses[expenseId]?.status === "deleted");
    expect(useAppStore.getState().groups[groupId]?.balances).toEqual(balancesOf(optimisticLedgerState(await foldServer(server))));

    held.resolve();
    await expect(pending).resolves.toMatchObject({ versionNo: 2 });
    await awaitProjectionRefreshes();
    await vi.waitUntil(() => useAppStore.getState().expenseDetails[expenseId]?.expense.deletedBy === ME_ID);
    expect(useAppStore.getState().expenseDetails[expenseId]?.expense).toMatchObject({
      status: "deleted",
      deletedBy: ME_ID,
      deletedAt: expect.any(String),
    });
    const expected = await foldServer(server);
    expect(useAppStore.getState().groups[groupId]?.balances).toEqual(balancesOf(expected));
    expect(optimisticLedgerState(expected)).toBe(expected);
  });

  it("restores the confirmed deletion when a refused restore rolls back, and leaves a survivor untouched", async () => {
    runSeq += 1;
    const groupId = uuid(2, runSeq);
    const expenseId = uuid(3, runSeq);
    const survivorId = uuid(5, runSeq);
    const server = await seedServer({ groupId, expenseId });
    await startSession(server);
    await deleteExpense(expenseId);
    await awaitProjectionRefreshes();
    await vi.waitUntil(() => useAppStore.getState().expenseDetails[expenseId]?.expense.deletedBy === ME_ID);
    await createExpense({ groupId, clientId: survivorId, header: headerFor(40_000), payload: payloadFor(40_000) });
    await awaitProjectionRefreshes();
    const confirmedSummary = useAppStore.getState().expenses[expenseId];
    const confirmedDetail = useAppStore.getState().expenseDetails[expenseId];
    const confirmedBalances = useAppStore.getState().groups[groupId]?.balances;
    expect(confirmedBalances).toEqual(balancesOf(await foldServer(server)));

    const held = Promise.withResolvers<void>();
    let holdNext = true;
    bindServer(server, {
      actorId: ME_ID,
      onRpc: async (fn) => {
        if (fn !== "append_expense_version" || !holdNext) return;
        holdNext = false;
        await held.promise;
        throw new LedgerError("network");
      },
    });

    const refused = restoreExpense(expenseId);
    await vi.waitUntil(() => useAppStore.getState().expenses[expenseId]?.status === "active");
    expect(useAppStore.getState().groups[groupId]?.balances).not.toEqual(confirmedBalances);

    held.resolve();
    await expect(refused).rejects.toMatchObject({ code: "network" });
    await awaitProjectionRefreshes();
    const expected = await foldServer(server);
    expect(useAppStore.getState().expenses[expenseId]).toEqual(confirmedSummary);
    expect(useAppStore.getState().expenseDetails[expenseId]).toEqual(confirmedDetail);
    expect(useAppStore.getState().expenses[survivorId]).toMatchObject({ versionNo: 1, totalCents: 40_000 });
    expect(useAppStore.getState().groups[groupId]?.balances).toEqual(balancesOf(expected));
    expect(optimisticLedgerState(expected)).toBe(expected);
  });
});
