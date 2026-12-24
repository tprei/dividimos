import { beforeEach, describe, expect, it, vi } from "vitest";
import { importAeadKey, generateSymmetricKeyBytes } from "@/keys/infrastructure/encryption";
import { randomBytes } from "@/keys/infrastructure/hash";
import { generateEncryptionKeyPair, importDecryptionKey } from "@/keys/infrastructure/key-wrapping";
import { generateIdentityKeyPair, importSigningKey } from "@/keys/infrastructure/signing";
import type { UnlockedAccount } from "@/keys/infrastructure/key-storage";
import { emptyGroupLedgerState, type GroupLedgerState } from "@/ledger/domain/fold";
import { rpc } from "@/shared/backend/rpc";
import { getAuthGeneration } from "@/shared/backend/session";
import { createExpense } from "@/expenses/application/save-expense";
import { publishLedgerOverlay, refreshLedgerProjection } from "@/groups/application/load-group";
import { LedgerError } from "@/shared/kernel/request-error";
import { FOLD_VERSION, type CachedGroupLedger } from "@/ledger/infrastructure/ledger-cache";
import { refreshExpense } from "@/expenses/application/load-expenses";
import { syncGroupLedger, syncGroupLedgerThrough } from "@/ledger/application/load-ledger";
import { currentEpochKey } from "@/keys/application/load-group-keys";
import { useKeyStore } from "@/keys/application/keys-store";
import type { ExpenseHeader, ExpensePayload } from "@/ledger/domain/expense-record";

vi.mock("@/shared/backend/rpc", () => ({
  rpc: vi.fn(),
  rpcVoid: vi.fn(),
  getSupabase: vi.fn(),
}));
vi.mock("@/shared/backend/session", () => ({
  getAuthGeneration: vi.fn(() => 1),
  advanceAuthGeneration: vi.fn(),
  onAuthGenerationChange: () => () => {},
}));

vi.mock("@/ledger/infrastructure/ledger-cache", () => ({
  FOLD_VERSION: 5,
  saveGroupLedger: vi.fn(),
  loadExpenseEnvelopes: vi.fn(),
  saveContents: vi.fn(),
  loadContents: vi.fn(),
  wipeLedgerCache: vi.fn(),
}));

vi.mock("@/ledger/application/load-ledger", () => ({
  syncGroupLedger: vi.fn(),
  syncGroupLedgerThrough: vi.fn(),
  loadExpenseContents: vi.fn(),
  loadMyExpenseContents: vi.fn(),
  loadExpenseHistory: vi.fn(),
}));

vi.mock("@/keys/application/load-group-keys", () => ({
  currentEpochKey: vi.fn(),
  epochKey: vi.fn(),
}));
vi.mock("@/keys/application/rotate-group-key", () => ({
  withCurrentEpoch: (_groupId: string, write: () => Promise<unknown>) => write(),
}));

vi.mock("@/groups/application/load-group", () => ({
  publishLedgerOverlay: vi.fn(),
  refreshLedgerProjection: vi.fn(),
}));
vi.mock("@/expenses/application/load-expenses", () => ({
  refreshExpense: vi.fn(),
}));

const ME = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const GROUP = "33333333-3333-4333-8333-333333333333";
const EXPENSE = "44444444-4444-4444-8444-444444444444";
const CREATED_AT = "2026-11-02T12:00:00.000Z";

const HEADER: ExpenseHeader = {
  occurredOn: "2026-01-15",
  title: "Almoço",
  merchantName: null,
  expenseType: "single_amount",
  totalCents: 1000,
  serviceFeeBasisPoints: 0,
  fixedFeeCents: 0,
};

const PAYLOAD: ExpensePayload = {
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

const REPLAYED_EXPENSE_FIELDS: readonly string[] = [
  "p_client_id",
  "p_group_id",
  "p_expense_id",
  "p_version_no",
  "p_epoch",
  "p_author_generation",
  "p_schema_version",
  "p_lifecycle",
  "p_participant_user_ids",
  "p_guest_ids",
  "p_prev_hash",
];

type DecodeFn = (raw: unknown) => { ok: true; value: unknown } | { ok: false; issue: unknown };

function respondWith(handlers: Record<string, () => unknown>): void {
  vi.mocked(rpc).mockImplementation(async (name: string, _args: unknown, decode: DecodeFn) => {
    const handler = handlers[name];
    if (!handler) throw new Error("unexpected rpc call");
    const decoded = decode(handler());
    if (!decoded.ok) throw new LedgerError("invalid_wire");
    return decoded.value;
  });
}

function baseState(): GroupLedgerState {
  const fresh = emptyGroupLedgerState(GROUP);
  fresh.members = new Map([
    [ME, "accepted"],
    [OTHER, "accepted"],
  ]);
  return fresh;
}

function fakeLedger(entry: GroupLedgerState, blockedAtSeq: number | null = null): CachedGroupLedger {
  return { foldVersion: FOLD_VERSION, groupId: GROUP, lastSeq: entry.lastSeq, state: entry, blockedAtSeq };
}

function expenseState(authorId: string): GroupLedgerState {
  const folded = baseState();
  folded.lastSeq = 1;
  folded.expenses.set(EXPENSE, {
    creatorId: authorId,
    createdAt: CREATED_AT,
    v1AssignmentRoomId: null,
    lastVersionNo: 1,
    versions: [{ seq: 1, versionNo: 1, valid: true, reason: null, lifecycle: "active", authorId }],
    current: null,
    invalidLatest: false,
    unsupported: false,
  });
  return folded;
}

describe("encrypted retry preflight", () => {
  beforeEach(async () => {
    vi.resetAllMocks();
    useKeyStore.getState().reset();

    const identity = await generateIdentityKeyPair();
    const encryption = await generateEncryptionKeyPair();
    const account: UnlockedAccount = {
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

    const epochKey = await importAeadKey(generateSymmetricKeyBytes());
    vi.mocked(currentEpochKey).mockResolvedValue({ epoch: 1, key: epochKey });
    vi.mocked(getAuthGeneration).mockReturnValue(1);
    vi.mocked(publishLedgerOverlay).mockResolvedValue(undefined);
    vi.mocked(refreshExpense).mockResolvedValue(undefined);
    vi.mocked(refreshLedgerProjection).mockResolvedValue(undefined);
    vi.mocked(syncGroupLedger).mockResolvedValue(fakeLedger(baseState()));
    vi.mocked(syncGroupLedgerThrough).mockResolvedValue(fakeLedger(baseState()));
    respondWith({
      append_expense_version: () => ({ expenseId: EXPENSE, versionNo: 1, ledgerVersion: 1, eventId: null }),
    });
  });

  it("replays a same-author create retry with identical deterministic arguments", async () => {
    vi.mocked(syncGroupLedgerThrough).mockResolvedValue(fakeLedger(expenseState(ME)));
    const first = await createExpense({ groupId: GROUP, clientId: EXPENSE, header: HEADER, payload: PAYLOAD });

    vi.mocked(syncGroupLedger).mockResolvedValue(fakeLedger(expenseState(ME)));
    const replay = await createExpense({ groupId: GROUP, clientId: EXPENSE, header: HEADER, payload: PAYLOAD });

    const expected = { groupId: GROUP, ledgerVersion: 1, eventId: null, expenseId: EXPENSE, versionNo: 1 };
    expect(first).toEqual(expected);
    expect(replay).toEqual(expected);

    const appendCalls = vi.mocked(rpc).mock.calls.filter((call) => call[0] === "append_expense_version");
    expect(appendCalls).toHaveLength(2);
    const [firstArgs, replayArgs] = appendCalls.map((call) => call[1] as Record<string, unknown>);
    expect(firstArgs.p_client_id).toBe(EXPENSE);
    expect(REPLAYED_EXPENSE_FIELDS.map((field) => replayArgs[field])).toEqual(
      REPLAYED_EXPENSE_FIELDS.map((field) => firstArgs[field]),
    );
  });
});
