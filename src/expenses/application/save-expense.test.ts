import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateSymmetricKeyBytes, importAeadKey } from "@/keys/infrastructure/encryption";
import { generateEncryptionKeyPair, importDecryptionKey } from "@/keys/infrastructure/key-wrapping";
import { generateIdentityKeyPair, importSigningKey } from "@/keys/infrastructure/signing";
import { useAppStore } from "@/store/app-store";
import { useKeyStore } from "@/keys/application/keys-store";
import type { ExpenseHeader, ExpenseSummary } from "@/ledger/domain/expense-record";
import { rpc } from "@/shared/backend/rpc";
import { getAuthGeneration } from "@/shared/backend/session";
import { refreshLedgerProjection } from "@/groups/application/load-group";
import { createExpense, deleteExpense, editExpense, expenseGroupId, restoreExpense } from "./save-expense";
import { LedgerError } from "@/shared/kernel/request-error";
import { refreshExpense } from "./load-expenses";
import { appendExpenseDeletion, appendExpenseEdit, appendExpenseRestore, appendNewExpense } from "./append-expense";
import { newDeleteIntent, newEditIntent, newRestoreIntent } from "@/ledger/application/write-intent";

vi.mock("@/shared/backend/rpc", () => ({
  rpc: vi.fn(),
}));
vi.mock("@/shared/backend/session", () => ({
  getAuthGeneration: vi.fn(() => 1),
  onAuthGenerationChange: vi.fn(),
}));
vi.mock("@/groups/application/load-group", () => ({
  refreshLedgerProjection: vi.fn(async () => undefined),
}));
vi.mock("@/expenses/application/load-expenses", () => ({
  refreshExpense: vi.fn(async () => undefined),
}));
vi.mock("./append-expense", () => ({
  appendNewExpense: vi.fn(),
  appendExpenseEdit: vi.fn(),
  appendExpenseDeletion: vi.fn(),
  appendExpenseRestore: vi.fn(),
}));

const GROUP = "20000000-0000-4000-8000-000000000001";
const OTHER_GROUP = "20000000-0000-4000-8000-000000000002";
const EXPENSE = "30000000-0000-4000-8000-000000000001";
const ME = "00000000-0000-4000-8000-000000000001";

const HEADER: ExpenseHeader = {
  occurredOn: "2026-11-26", title: "Almoço", merchantName: null, expenseType: "single_amount", totalCents: 1000,
  serviceFeeBasisPoints: 0, fixedFeeCents: 0, receiptAccessKey: "3".repeat(44),
};

const PAYLOAD = {
  items: [], participants: [{ kind: "user" as const, userId: ME }], shares: [1000],
  payers: [{ participantIndex: 0, amountCents: 1000 }], itemAssignments: null,
};

const notified: unknown[] = [];

function summary(groupId: string): ExpenseSummary {
  return {
    id: EXPENSE, groupId, creatorId: ME, status: "active", occurredOn: "2026-11-26", createdAt: "2026-11-26T10:00:00.000Z",
    versionNo: 3, title: "Almoço", merchantName: null, expenseType: "single_amount", totalCents: 1000, myShareCents: 1000,
    myPaidCents: 1000, participantCount: 1,
  };
}

beforeEach(async () => {
  vi.clearAllMocks();
  vi.mocked(getAuthGeneration).mockReturnValue(1);
  vi.mocked(refreshLedgerProjection).mockResolvedValue();
  vi.mocked(refreshExpense).mockResolvedValue();
  useAppStore.getState().reset();
  const identity = await generateIdentityKeyPair();
  const encryption = await generateEncryptionKeyPair();
  useKeyStore.getState().setAccount({
    userId: ME,
    generation: 1,
    identityPublicRaw: identity.publicRaw,
    encryptionPublicRaw: encryption.publicRaw,
    signingKey: await importSigningKey(identity.privatePkcs8),
    decryptionKey: await importDecryptionKey(encryption.privatePkcs8),
    selfDataKey: await importAeadKey(generateSymmetricKeyBytes()),
    receiptDigestKey: generateSymmetricKeyBytes(),
    vendorDataKey: await importAeadKey(generateSymmetricKeyBytes()),
  });
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: { body: string }) => {
    notified.push(JSON.parse(init.body));
    return new Response(null, { status: 204 });
  }));
});

afterEach(() => {
  notified.splice(0);
  vi.unstubAllGlobals();
});

describe("encrypted expense mutations", () => {
  it("creates under the client id and notifies only a newly stored event", async () => {
    vi.mocked(appendNewExpense).mockResolvedValue({ expenseId: EXPENSE, versionNo: 1, ledgerVersion: 7, eventId: 41 });

    const ack = await createExpense({ groupId: GROUP, clientId: EXPENSE, header: HEADER, payload: PAYLOAD });

    expect(appendNewExpense).toHaveBeenCalledWith({
      groupId: GROUP, expenseId: EXPENSE, clientId: EXPENSE, header: HEADER, payload: PAYLOAD,
      assignmentRoomId: null, receiptAccessKey: HEADER.receiptAccessKey,
    });
    expect(ack).toEqual({ groupId: GROUP, ledgerVersion: 7, eventId: 41, expenseId: EXPENSE, versionNo: 1 });
    expect(refreshLedgerProjection).toHaveBeenCalledWith(GROUP);
    expect(refreshExpense).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(notified).toEqual([{ eventId: 41 }]));

    vi.mocked(appendNewExpense).mockResolvedValue({ expenseId: EXPENSE, versionNo: 1, ledgerVersion: 7, eventId: null });
    await createExpense({ groupId: GROUP, clientId: EXPENSE, header: { ...HEADER, receiptAccessKey: undefined }, payload: PAYLOAD });
    expect(vi.mocked(appendNewExpense).mock.lastCall?.[0].receiptAccessKey).toBeNull();
    expect(notified).toEqual([{ eventId: 41 }]);
  });

  it("sends the captured version and resolves a group the store lacks through the locator", async () => {
    vi.mocked(appendExpenseEdit).mockResolvedValue({ expenseId: EXPENSE, versionNo: 4, ledgerVersion: 9, eventId: 50 });
    useAppStore.setState({ expenses: { [EXPENSE]: summary(GROUP) } });

    const edit = newEditIntent({ groupId: GROUP, expenseId: EXPENSE, expectedVersionNo: 3, header: HEADER, payload: PAYLOAD });
    await editExpense(edit);
    expect(appendExpenseEdit).toHaveBeenCalledWith(edit);
    expect(rpc).not.toHaveBeenCalled();
    expect(refreshExpense).toHaveBeenCalledWith(EXPENSE);

    useAppStore.getState().reset();
    vi.mocked(rpc).mockResolvedValue({ groupId: OTHER_GROUP, assignmentRoom: null, claimLinks: [] });
    await expect(expenseGroupId(EXPENSE)).resolves.toBe(OTHER_GROUP);
    expect(rpc).toHaveBeenCalledWith("get_ledger_expense_context", { p_expense_id: EXPENSE }, expect.any(Function));

    vi.mocked(appendExpenseDeletion).mockResolvedValue({ expenseId: EXPENSE, versionNo: 5, ledgerVersion: 10, eventId: 51 });
    const removal = newDeleteIntent({ groupId: OTHER_GROUP, expenseId: EXPENSE });
    await expect(deleteExpense(removal)).resolves.toMatchObject({ groupId: OTHER_GROUP, versionNo: 5 });
    expect(appendExpenseDeletion).toHaveBeenCalledWith(removal);
  });

  it("reconciles the group after a refused write and reports the refusal", async () => {
    useAppStore.setState({ expenses: { [EXPENSE]: summary(GROUP) } });
    vi.mocked(appendExpenseRestore).mockRejectedValue(new LedgerError("stale_version"));

    await expect(restoreExpense(newRestoreIntent({ groupId: GROUP, expenseId: EXPENSE })))
      .rejects.toMatchObject({ code: "stale_version" });
    expect(refreshLedgerProjection).toHaveBeenCalledWith(GROUP);
    expect(notified).toEqual([]);

    vi.mocked(refreshLedgerProjection).mockClear();
    vi.mocked(appendExpenseRestore).mockImplementation(async () => {
      vi.mocked(getAuthGeneration).mockReturnValue(2);
      throw new LedgerError("unauthenticated");
    });
    await expect(restoreExpense(newRestoreIntent({ groupId: GROUP, expenseId: EXPENSE })))
      .rejects.toMatchObject({ code: "unauthenticated" });
    expect(refreshLedgerProjection).not.toHaveBeenCalled();
  });

  it("keeps a confirmed write when the reads after it fail", async () => {
    useAppStore.setState({ expenses: { [EXPENSE]: summary(GROUP) } });
    vi.mocked(refreshLedgerProjection).mockRejectedValue(new LedgerError("network"));
    vi.mocked(refreshExpense).mockRejectedValue(new LedgerError("network"));
    vi.mocked(appendExpenseRestore).mockResolvedValue({ expenseId: EXPENSE, versionNo: 6, ledgerVersion: 11, eventId: 52 });

    await expect(restoreExpense(newRestoreIntent({ groupId: GROUP, expenseId: EXPENSE })))
      .resolves.toMatchObject({ versionNo: 6, eventId: 52 });
    expect(notified).toEqual([{ eventId: 52 }]);
  });

  it("does not reconcile a refused create once the account has changed", async () => {
    vi.mocked(appendNewExpense).mockImplementationOnce(async () => {
      vi.mocked(getAuthGeneration).mockReturnValue(2);
      throw new LedgerError("unauthenticated");
    });

    await expect(createExpense({ groupId: GROUP, clientId: EXPENSE, header: HEADER, payload: PAYLOAD }))
      .rejects.toMatchObject({ code: "unauthenticated" });
    expect(refreshLedgerProjection).not.toHaveBeenCalled();
    expect(notified).toEqual([]);
  });

  it("reports a stale edit, reconciles its group, and lets a fresh edit land", async () => {
    useAppStore.setState({ expenses: { [EXPENSE]: summary(GROUP) } });
    const before = useAppStore.getState().expenses[EXPENSE];
    vi.mocked(appendExpenseEdit).mockRejectedValueOnce(new LedgerError("stale_version"));

    await expect(editExpense(newEditIntent({ groupId: GROUP, expenseId: EXPENSE, expectedVersionNo: 2, header: HEADER, payload: PAYLOAD })))
      .rejects.toMatchObject({ code: "stale_version" });
    expect(useAppStore.getState().expenses[EXPENSE]).toBe(before);
    expect(refreshLedgerProjection).toHaveBeenCalledWith(GROUP);
    expect(notified).toEqual([]);

    vi.mocked(appendExpenseEdit).mockResolvedValueOnce({ expenseId: EXPENSE, versionNo: 4, ledgerVersion: 9, eventId: 50 });
    await expect(editExpense(newEditIntent({ groupId: GROUP, expenseId: EXPENSE, expectedVersionNo: 3, header: HEADER, payload: PAYLOAD })))
      .resolves.toMatchObject({ versionNo: 4, eventId: 50 });
    expect(refreshExpense).toHaveBeenCalledWith(EXPENSE);
    expect(notified).toEqual([{ eventId: 50 }]);
  });

  it("reconciles only the refused write's group and keeps another group's entry", async () => {
    vi.mocked(appendNewExpense).mockImplementationOnce(async () => {
      useAppStore.setState({ expenses: { [EXPENSE]: summary(OTHER_GROUP) } });
      throw new LedgerError("network");
    });

    await expect(createExpense({ groupId: GROUP, clientId: EXPENSE, header: HEADER, payload: PAYLOAD }))
      .rejects.toMatchObject({ code: "network" });
    expect(refreshLedgerProjection).toHaveBeenCalledTimes(1);
    expect(refreshLedgerProjection).toHaveBeenCalledWith(GROUP);
    expect(useAppStore.getState().expenses[EXPENSE]).toEqual(summary(OTHER_GROUP));
  });
});
