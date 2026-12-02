import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "@/stores/app-store";
import type { ExpenseHeader, ExpenseSummary } from "@/types/ledger";
import { getAuthGeneration, rpc } from "./client";
import { refreshLedgerExpense, refreshLedgerProjection } from "./encrypted-ledger-refresh";
import { createExpense, deleteExpense, editExpense, restoreExpense } from "./encrypted-expense-mutations";
import { LedgerError } from "./errors";
import { appendExpenseDeletion, appendExpenseEdit, appendExpenseRestore, appendNewExpense } from "./ledger-write";

vi.mock("./client", () => ({ rpc: vi.fn(), getAuthGeneration: vi.fn(() => 1) }));
vi.mock("./encrypted-ledger-refresh", () => ({
  refreshLedgerProjection: vi.fn(async () => undefined),
  refreshLedgerExpense: vi.fn(async () => undefined),
}));
vi.mock("./ledger-write", () => ({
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

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getAuthGeneration).mockReturnValue(1);
  vi.mocked(refreshLedgerProjection).mockResolvedValue();
  vi.mocked(refreshLedgerExpense).mockResolvedValue();
  useAppStore.getState().reset();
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
    expect(refreshLedgerExpense).not.toHaveBeenCalled();
    expect(notified).toEqual([{ eventId: 41 }]);

    vi.mocked(appendNewExpense).mockResolvedValue({ expenseId: EXPENSE, versionNo: 1, ledgerVersion: 7, eventId: null });
    await createExpense({ groupId: GROUP, clientId: EXPENSE, header: { ...HEADER, receiptAccessKey: undefined }, payload: PAYLOAD });
    expect(vi.mocked(appendNewExpense).mock.lastCall?.[0].receiptAccessKey).toBeNull();
    expect(notified).toEqual([{ eventId: 41 }]);
  });

  it("finds the group in the store before asking the locator, and sends the captured version", async () => {
    vi.mocked(appendExpenseEdit).mockResolvedValue({ expenseId: EXPENSE, versionNo: 4, ledgerVersion: 9, eventId: 50 });
    useAppStore.getState().upsertExpense(summary(GROUP));

    await editExpense({ expenseId: EXPENSE, expectedVersionNo: 3, header: HEADER, payload: PAYLOAD });
    expect(appendExpenseEdit).toHaveBeenCalledWith({
      expenseId: EXPENSE, groupId: GROUP, expectedVersionNo: 3, header: HEADER, payload: PAYLOAD,
    });
    expect(rpc).not.toHaveBeenCalled();
    expect(refreshLedgerExpense).toHaveBeenCalledWith(EXPENSE);

    useAppStore.getState().reset();
    vi.mocked(rpc).mockResolvedValue({ groupId: OTHER_GROUP, assignmentRoom: null, claimLinks: [] });
    vi.mocked(appendExpenseDeletion).mockResolvedValue({ expenseId: EXPENSE, versionNo: 5, ledgerVersion: 10, eventId: 51 });
    await expect(deleteExpense(EXPENSE)).resolves.toMatchObject({ groupId: OTHER_GROUP, versionNo: 5 });
    expect(rpc).toHaveBeenCalledWith("get_ledger_expense_context", { p_expense_id: EXPENSE }, expect.any(Function));
    expect(appendExpenseDeletion).toHaveBeenCalledWith({ expenseId: EXPENSE, groupId: OTHER_GROUP });
  });

  it("reconciles the group after a refused write and reports the refusal", async () => {
    useAppStore.getState().upsertExpense(summary(GROUP));
    vi.mocked(appendExpenseRestore).mockRejectedValue(new LedgerError("stale_version"));

    await expect(restoreExpense(EXPENSE)).rejects.toMatchObject({ code: "stale_version" });
    expect(refreshLedgerProjection).toHaveBeenCalledWith(GROUP);
    expect(notified).toEqual([]);

    vi.mocked(refreshLedgerProjection).mockClear();
    vi.mocked(appendExpenseRestore).mockImplementation(async () => {
      vi.mocked(getAuthGeneration).mockReturnValue(2);
      throw new LedgerError("unauthenticated");
    });
    await expect(restoreExpense(EXPENSE)).rejects.toMatchObject({ code: "unauthenticated" });
    expect(refreshLedgerProjection).not.toHaveBeenCalled();
  });

  it("keeps a confirmed write when the reads after it fail", async () => {
    useAppStore.getState().upsertExpense(summary(GROUP));
    vi.mocked(refreshLedgerProjection).mockRejectedValue(new LedgerError("network"));
    vi.mocked(refreshLedgerExpense).mockRejectedValue(new LedgerError("network"));
    vi.mocked(appendExpenseRestore).mockResolvedValue({ expenseId: EXPENSE, versionNo: 6, ledgerVersion: 11, eventId: 52 });

    await expect(restoreExpense(EXPENSE)).resolves.toMatchObject({ versionNo: 6, eventId: 52 });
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
    useAppStore.getState().upsertExpense(summary(GROUP));
    const before = useAppStore.getState().expenses[EXPENSE];
    vi.mocked(appendExpenseEdit).mockRejectedValueOnce(new LedgerError("stale_version"));

    await expect(editExpense({ expenseId: EXPENSE, expectedVersionNo: 2, header: HEADER, payload: PAYLOAD }))
      .rejects.toMatchObject({ code: "stale_version" });
    expect(useAppStore.getState().expenses[EXPENSE]).toBe(before);
    expect(refreshLedgerProjection).toHaveBeenCalledWith(GROUP);
    expect(notified).toEqual([]);

    vi.mocked(appendExpenseEdit).mockResolvedValueOnce({ expenseId: EXPENSE, versionNo: 4, ledgerVersion: 9, eventId: 50 });
    await expect(editExpense({ expenseId: EXPENSE, expectedVersionNo: 3, header: HEADER, payload: PAYLOAD }))
      .resolves.toMatchObject({ versionNo: 4, eventId: 50 });
    expect(refreshLedgerExpense).toHaveBeenCalledWith(EXPENSE);
    expect(notified).toEqual([{ eventId: 50 }]);
  });

  it("reconciles only the refused write's group and keeps another group's entry", async () => {
    vi.mocked(appendNewExpense).mockImplementationOnce(async () => {
      useAppStore.getState().upsertExpense(summary(OTHER_GROUP));
      throw new LedgerError("network");
    });

    await expect(createExpense({ groupId: GROUP, clientId: EXPENSE, header: HEADER, payload: PAYLOAD }))
      .rejects.toMatchObject({ code: "network" });
    expect(refreshLedgerProjection).toHaveBeenCalledTimes(1);
    expect(refreshLedgerProjection).toHaveBeenCalledWith(GROUP);
    expect(useAppStore.getState().expenses[EXPENSE]).toEqual(summary(OTHER_GROUP));
  });
});
