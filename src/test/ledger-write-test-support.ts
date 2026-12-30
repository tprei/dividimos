import { expect, vi } from "vitest";
import { generateSymmetricKeyBytes, importAeadKey } from "@/keys/infrastructure/encryption";
import { fromPgBytea } from "@/shared/kernel/bytes";
import { randomBytes } from "@/keys/infrastructure/hash";
import { generateEncryptionKeyPair, importDecryptionKey } from "@/keys/infrastructure/key-wrapping";
import { generateIdentityKeyPair, importSigningKey } from "@/keys/infrastructure/signing";
import type { UnlockedAccount } from "@/keys/infrastructure/key-storage";
import type * as EnvelopeModule from "@/ledger/infrastructure/fact-envelope";
import {
  emptyGroupLedgerState,
  type GroupLedgerState,
  type SettlementFoldEntry,
  type CachedGroupLedger,
} from "@/ledger/domain/fold";
import { rpc } from "@/shared/backend/rpc";
import { currentEpochKey } from "@/keys/application/load-group-keys";
import { RequestError } from "@/shared/kernel/request-error";
import {
  FOLD_VERSION,
  readCachedFactsAt,
  readCachedContents,
  readCachedEnvelopes,
} from "@/ledger/infrastructure/ledger-cache";
import { loadExpenseHistory, loadLedger, loadLedgerThrough } from "@/ledger/application/load-ledger";
import { useKeyStore } from "@/keys/application/keys-store";
import type { ExpenseHeader, ExpensePayload } from "@/ledger/domain/expense-record";

vi.mock("@/shared/backend/rpc", () => ({
  rpc: vi.fn(),
  rpcVoid: vi.fn(),
  getSupabase: vi.fn(),
}));

vi.mock("@/ledger/infrastructure/ledger-cache", () => ({
  FOLD_VERSION: 2,
  wipeLedgerCache: vi.fn(),
  writeCachedContents: vi.fn(),
  readCachedContents: vi.fn(),
  readCachedFactsAt: vi.fn(),
  readCachedEnvelopes: vi.fn(),
  writeCachedLedger: vi.fn(),
}));

vi.mock("@/ledger/application/load-ledger", () => ({
  loadExpenseHistory: vi.fn(),
  loadLedgerThrough: vi.fn(),
  loadLedger: vi.fn(),
}));

vi.mock("@/keys/application/load-group-keys", () => ({
  currentEpochKey: vi.fn(),
}));
vi.mock("@/keys/application/epoch-keys", () => ({
  epochKey: vi.fn(),
}));

vi.mock("@/keys/application/rotate-group-key", () => ({
  withCurrentEpoch: vi.fn((_groupId: string, write: () => Promise<unknown>) => write()),
}));

vi.mock("@/groups/application/read-group", () => ({
  showPendingFacts: vi.fn(async () => undefined),
}));

vi.mock("@/ledger/infrastructure/fact-envelope", async (importOriginal) => {
  const actual = await importOriginal<typeof EnvelopeModule>();
  return {
    ...actual,
    sealExpenseVersion: vi.fn(actual.sealExpenseVersion),
    sealSettlementVoid: vi.fn(actual.sealSettlementVoid),
  };
});

export const ME = "11111111-1111-4111-8111-111111111111";
export const OTHER = "22222222-2222-4222-8222-222222222222";
export const GROUP = "33333333-3333-4333-8333-333333333333";
export const EXPENSE = "44444444-4444-4444-8444-444444444444";
export const CLIENT = "55555555-5555-4555-8555-555555555555";
export const SETTLEMENT = "66666666-6666-4666-8666-666666666666";
export const OPERATION = "77777777-7777-4777-8777-777777777777";
export const GUEST = "88888888-8888-4888-8888-888888888888";
export const CREATED_AT = "2026-11-02T12:00:00.000Z";

export const HEADER: ExpenseHeader = {
  occurredOn: "2026-01-15",
  title: "Almoço",
  merchantName: null,
  expenseType: "single_amount",
  totalCents: 1000,
  serviceFeeBasisPoints: 0,
  fixedFeeCents: 0,
  discountCents: 0,
};

export const PAYLOAD: ExpensePayload = {
  items: [],
  participants: [
    { kind: "user", userId: ME },
    { kind: "user", userId: OTHER },
  ],
  shares: [500, 500],
  payers: [{ participantIndex: 0, amountCents: 1000 }],
  itemAssignments: null,
  splitMethod: null,
};

export const SORTED_IDS = [ME, OTHER].sort();

export type DecodeFn = (raw: unknown) => { ok: true; value: unknown } | { ok: false; issue: unknown };

export function respondWith(handlers: Record<string, () => unknown>): void {
  vi.mocked(rpc).mockImplementation(async (name: string, _args: unknown, decode: DecodeFn) => {
    const handler = handlers[name];
    if (!handler) throw new RequestError("unknown", { message: `unexpected rpc: ${String(name)}` });
    const decoded = decode(handler());
    if (!decoded.ok) throw new RequestError("invalid_wire");
    return decoded.value;
  });
}

export const ACKS = {
  append_expense_version: () => ({
    expenseId: EXPENSE,
    versionNo: lastCallArgs().p_version_no,
    ledgerVersion: 7,
    eventId: 41,
  }),
  append_settlement: () => ({ settlementId: SETTLEMENT, ledgerVersion: 8, eventId: 42 }),
  append_settlement_void: () => ({ ledgerVersion: 9, eventId: 43 }),
};

export let account: UnlockedAccount;
export let epochKey: CryptoKey;
export let state: GroupLedgerState;

export function baseState(): GroupLedgerState {
  const fresh = emptyGroupLedgerState(GROUP);
  fresh.members = new Map([
    [ME, "accepted"],
    [OTHER, "accepted"],
  ]);
  return fresh;
}

export function fakeLedger(entry: GroupLedgerState, blockedAtSeq: number | null = null): CachedGroupLedger {
  return { foldVersion: FOLD_VERSION, groupId: GROUP, lastSeq: entry.lastSeq, state: entry, blockedAtSeq };
}

export function confirmedSettlement(): SettlementFoldEntry {
  return {
    seq: 8,
    settlementId: SETTLEMENT,
    operationId: OPERATION,
    fromKind: "user",
    fromId: ME,
    toUserId: OTHER,
    authorId: ME,
    amountCents: 500,
    allowOverpay: false,
    createdAt: CREATED_AT,
    valid: true,
    reason: null,
    voided: false,
    voidSeq: null,
    voidedAt: null,
    voidedBy: null,
  };
}

export async function confirmedLedger(_groupId: string, seq: number): Promise<CachedGroupLedger> {
  const folded = baseState();
  folded.lastSeq = seq;
  if (seq === 7) {
    const { p_version_no: versionNo, p_lifecycle: lifecycle, p_version_hash: hash } = lastCallArgs();
    if (
      typeof versionNo !== "number" ||
      typeof hash !== "string" ||
      (lifecycle !== "active" && lifecycle !== "deleted")
    ) {
      throw new Error("Missing expense slot");
    }
    folded.expenses.set(EXPENSE, {
      creatorId: ME,
      createdAt: CREATED_AT,
      v1AssignmentRoomId: null,
      lastVersionNo: versionNo,
      current: null,
      invalidLatest: false,
      unsupported: false,
      versions: [
        {
          seq,
          versionNo,
          lifecycle,
          valid: true,
          reason: null,
          authorId: ME,
          versionHash: fromPgBytea(hash),
          money: null,
        },
      ],
    });
  } else if (seq === 8) {
    folded.settlements.set(SETTLEMENT, confirmedSettlement());
  } else if (seq === 9) {
    folded.settlements.set(SETTLEMENT, { ...confirmedSettlement(), voided: true, voidSeq: 9, voidedBy: ME });
    folded.voidVerdicts.set(seq, { ok: true });
  }
  return fakeLedger(folded);
}

export function newExpense(): { groupId: string; expenseId: string; clientId: string } {
  return { groupId: GROUP, expenseId: EXPENSE, clientId: CLIENT };
}

export function lastCallArgs(): Record<string, unknown> {
  const calls = vi.mocked(rpc).mock.calls;
  expect(calls.length).toBeGreaterThan(0);
  return calls[calls.length - 1][1] as Record<string, unknown>;
}

export function callArgs(index: number): Record<string, unknown> {
  return vi.mocked(rpc).mock.calls[index][1] as Record<string, unknown>;
}

export async function resetLedgerWriteTest(): Promise<void> {
  vi.resetAllMocks();
  useKeyStore.getState().reset();

  const identity = await generateIdentityKeyPair();
  const encryption = await generateEncryptionKeyPair();
  account = {
    userId: ME,
    generation: 1,
    identityPublicRaw: identity.publicRaw,
    encryptionPublicRaw: encryption.publicRaw,
    signingKey: await importSigningKey(identity.privatePkcs8),
    decryptionKey: await importDecryptionKey(encryption.privatePkcs8),
    selfDataKey: await importAeadKey(generateSymmetricKeyBytes()),
    receiptDigestKey: randomBytes(32),
    vendorDataKey: await importAeadKey(generateSymmetricKeyBytes()),
  };
  useKeyStore.getState().setAccount(account);

  epochKey = await importAeadKey(generateSymmetricKeyBytes());
  vi.mocked(currentEpochKey).mockResolvedValue({ epoch: 1, key: epochKey });

  state = baseState();
  vi.mocked(loadLedger).mockResolvedValue(fakeLedger(state));
  vi.mocked(loadLedgerThrough).mockImplementation(confirmedLedger);
  vi.mocked(readCachedEnvelopes).mockResolvedValue([]);
  vi.mocked(readCachedContents).mockResolvedValue(new Map());
  vi.mocked(readCachedFactsAt).mockResolvedValue([]);
  vi.mocked(loadExpenseHistory).mockRejectedValue(
    new RequestError("unknown", { message: "unexpected loadExpenseHistory" }),
  );
  respondWith(ACKS);
}

export function setLedgerWriteTestState(next: GroupLedgerState): void {
  state = next;
}
