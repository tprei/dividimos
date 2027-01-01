import {
  AT,
  content,
  EXPENSE,
  expenseVersion,
  GROUP,
  GUEST,
  GUEST_EXPENSE,
  ledgerOf,
  ledgerRpc,
  ME_ID,
  paymentFact,
  PEER,
  resetLedgerRefreshTest,
} from "@/test/encrypted-ledger-refresh-test-support";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { encodeMoneyV1 } from "@/ledger/domain/fact-codec";
import type { DecryptedExpenseVersion, DecryptedFact, DecryptedGuestClaim, MoneyV1 } from "@/ledger/domain/facts";
import { useAppStore } from "@/store/app-store";
import { expenseReadKey, settlementReadKey } from "@/store/read-keys";
import type { LedgerExpenseContext } from "@/ledger/domain/expense-record";
import { rpc } from "@/shared/backend/rpc";
import { readGroup } from "./read-group";
import { RequestError } from "@/shared/kernel/request-error";
import type { CachedGroupLedger } from "@/ledger/domain/fold";
import { loadExpense } from "@/expenses/application/load-expenses";
import {
  loadContentVersions,
  loadExpenseHistory,
  loadLedger,
  type ExpenseHistory,
} from "@/ledger/application/load-ledger";
import { loadSettlement } from "@/settlements/application/load-payment";
import { startNewSession } from "@/shared/backend/session";

beforeEach(resetLedgerRefreshTest);

describe("open ledger details", () => {
  const initial = expenseVersion({ groupId: GROUP, expenseId: EXPENSE, seq: 3, versionNo: 1, totalCents: 1000 });
  const initialContent = content("Almoço");

  beforeEach(() => {
    vi.mocked(loadExpenseHistory).mockResolvedValue({
      versions: [initial],
      contents: new Map([[1, initialContent]]),
      contentHashes: new Map(),
      chainValid: true,
    });
  });

  it("keeps a fresh expense detail without re-reading it", async () => {
    await loadExpense(EXPENSE);
    const detail = useAppStore.getState().expenseDetails[EXPENSE];
    expect(detail?.expense.currentVersionNo).toBe(1);
    vi.clearAllMocks();

    await readGroup(GROUP);

    expect(useAppStore.getState().expenseDetails[EXPENSE]).toBe(detail);
    expect(rpc).not.toHaveBeenCalledWith("get_ledger_expense_context", expect.anything(), expect.any(Function));
  });

  it("installs detail and room metadata from one contextual lookup", async () => {
    vi.mocked(rpc).mockImplementationOnce(
      async () =>
        ({
          groupId: GROUP,
          assignmentRoom: { id: "room", hostUserId: ME_ID },
          claimLinks: [],
        }) satisfies LedgerExpenseContext,
    );

    await loadExpense(EXPENSE);

    expect(vi.mocked(rpc).mock.calls.filter(([name]) => name === "get_ledger_expense_context")).toHaveLength(1);
    expect(useAppStore.getState().expenseDetails[EXPENSE]?.expense.currentVersionNo).toBe(1);
    expect(useAppStore.getState().assignmentRoomsByExpenseId[EXPENSE]).toEqual({ id: "room", hostUserId: ME_ID });
    expect(useAppStore.getState().reads[expenseReadKey(EXPENSE)]).toEqual({ status: "ready" });
  });

  it.each(["active", "deleted"] as const)("re-reads an open expense after a remote %s version", async (lifecycle) => {
    await loadExpense(EXPENSE);
    const next = { ...initial, seq: 4, versionNo: 2, lifecycle };
    const nextContent = content(lifecycle === "active" ? "Almoço em grupo" : "Almoço");
    vi.mocked(loadLedger).mockResolvedValue(ledgerOf(GROUP, null, [next]));
    vi.mocked(loadContentVersions).mockResolvedValue([
      { groupId: GROUP, expenseId: EXPENSE, versionNo: 2, content: nextContent },
    ]);
    vi.mocked(loadExpenseHistory).mockResolvedValue({
      versions: [initial, next],
      contents: new Map([
        [1, initialContent],
        [2, nextContent],
      ]),
      contentHashes: new Map(),
      chainValid: true,
    });

    await readGroup(GROUP);

    await vi.waitFor(
      () =>
        expect(useAppStore.getState().expenseDetails[EXPENSE]).toMatchObject({
          expense: { currentVersionNo: 2, status: lifecycle },
          current: { versionNo: 2, title: nextContent.title },
        }),
      { interval: 5 },
    );
  });

  it("re-opens the history when only the recorded version changes", async () => {
    await loadExpense(EXPENSE);
    expect(useAppStore.getState().expenseHealth[EXPENSE]?.chainValid).toBe(true);
    const rejected = { ...initial, seq: 4, versionNo: 2, signatureValid: false };
    vi.mocked(loadLedger).mockResolvedValue(ledgerOf(GROUP, null, [rejected]));
    const history = Promise.withResolvers<ExpenseHistory>();
    vi.mocked(loadExpenseHistory).mockReturnValue(history.promise);

    await readGroup(GROUP);

    expect(useAppStore.getState().expenseHealth[EXPENSE]).toMatchObject({
      lastRecordedVersionNo: 2,
      invalidLatest: true,
      chainValid: null,
    });
    history.resolve({
      versions: [initial, rejected],
      contents: new Map([[1, initialContent]]),
      contentHashes: new Map(),
      chainValid: false,
    });
    await vi.waitFor(() => expect(useAppStore.getState().expenseHealth[EXPENSE]?.chainValid).toBe(false), {
      interval: 5,
    });
    expect(useAppStore.getState().expenseDetails[EXPENSE]?.expense.currentVersionNo).toBe(1);
    expect(useAppStore.getState().reads[expenseReadKey(EXPENSE)]).toEqual({ status: "ready" });
  });

  it("evicts an open expense and its room link once a refused create is denied", async () => {
    const refused = { ...initial, expenseId: GUEST_EXPENSE, seq: 4 };
    vi.mocked(loadLedger).mockResolvedValue(ledgerOf(GROUP, null, [refused]));
    vi.mocked(loadExpenseHistory).mockResolvedValue({
      versions: [refused],
      contents: new Map([[1, initialContent]]),
      contentHashes: new Map(),
      chainValid: true,
    });
    vi.mocked(rpc).mockImplementationOnce(
      async () =>
        ({
          groupId: GROUP,
          assignmentRoom: { id: "room", hostUserId: ME_ID },
          claimLinks: [],
        }) satisfies LedgerExpenseContext,
    );
    await loadExpense(GUEST_EXPENSE);
    expect(useAppStore.getState().assignmentRoomsByExpenseId[GUEST_EXPENSE]).toEqual({ id: "room", hostUserId: ME_ID });
    vi.mocked(loadLedger).mockResolvedValue(ledgerOf(GROUP));
    vi.mocked(rpc).mockImplementation(async (name: unknown, args: unknown) => {
      if (name === "get_ledger_expense_context") throw new RequestError("not_a_member");
      return ledgerRpc(name, args);
    });

    await readGroup(GROUP);

    await vi.waitFor(
      () => {
        const state = useAppStore.getState();
        expect(state.expenseDetails[GUEST_EXPENSE]).toBeUndefined();
        expect(state.assignmentRoomsByExpenseId[GUEST_EXPENSE]).toBeUndefined();
        expect(state.reads[expenseReadKey(GUEST_EXPENSE)]).toEqual({ status: "error", code: "not_a_member" });
      },
      { interval: 5 },
    );
    vi.mocked(rpc).mockClear();
    await readGroup(GROUP);
    expect(rpc).not.toHaveBeenCalledWith("get_ledger_expense_context", expect.anything(), expect.any(Function));
  });

  it("re-reads an open expense when its guest is claimed without a new version", async () => {
    const money: MoneyV1 = {
      v: 1,
      expenseType: "single_amount",
      totalCents: 1000,
      participants: [
        { kind: "user", userId: ME_ID },
        { kind: "guest", guestId: GUEST, displayName: "Bia" },
      ],
      shares: [500, 500],
      payers: [{ participantIndex: 0, amountCents: 1000 }],
      assignmentRoomId: null,
    };
    const guestExpense: DecryptedExpenseVersion = {
      ...initial,
      expenseId: GUEST_EXPENSE,
      seq: 4,
      participantUserIds: [ME_ID],
      guestIds: [GUEST],
      money,
      moneyJson: encodeMoneyV1(money),
    };
    const claim: DecryptedGuestClaim = {
      kind: "guest_claim",
      seq: 5,
      groupId: GROUP,
      guestId: GUEST,
      userId: PEER,
      createdAt: AT,
    };
    vi.mocked(loadLedger).mockResolvedValue(ledgerOf(GROUP, null, [guestExpense]));
    vi.mocked(loadExpenseHistory).mockResolvedValue({
      versions: [guestExpense],
      contents: new Map([[1, initialContent]]),
      contentHashes: new Map(),
      chainValid: true,
    });
    await loadExpense(GUEST_EXPENSE);
    const secondPerson = () => useAppStore.getState().expenseDetails[GUEST_EXPENSE]?.participants[1];
    expect(secondPerson()).toMatchObject({ kind: "guest", user: null, guest: { id: GUEST } });
    vi.mocked(loadLedger).mockResolvedValue(ledgerOf(GROUP, null, [guestExpense, claim]));

    await readGroup(GROUP);

    await vi.waitFor(() => expect(secondPerson()).toMatchObject({ kind: "user", user: { id: PEER }, guest: null }), {
      interval: 5,
    });
  });

  it("keeps one history read when the fold and the history agree", async () => {
    await loadExpense(EXPENSE);

    expect(loadExpenseHistory).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().expenseDetails[EXPENSE]?.expense.currentVersionNo).toBe(1);
  });

  it("reads the history again once when the fold records a version the first read lacks", async () => {
    const next = { ...initial, seq: 4, versionNo: 2 };
    const nextContent = content("Almoço em grupo");
    vi.mocked(loadLedger).mockResolvedValue(ledgerOf(GROUP, null, [next]));
    vi.mocked(loadExpenseHistory)
      .mockResolvedValueOnce({
        versions: [initial],
        contents: new Map([[1, initialContent]]),
        contentHashes: new Map(),
        chainValid: true,
      })
      .mockResolvedValueOnce({
        versions: [initial, next],
        contents: new Map([
          [1, initialContent],
          [2, nextContent],
        ]),
        contentHashes: new Map(),
        chainValid: true,
      });

    await loadExpense(EXPENSE);

    expect(loadExpenseHistory).toHaveBeenCalledTimes(2);
    expect(vi.mocked(rpc).mock.calls.filter(([name]) => name === "get_ledger_expense_context")).toHaveLength(1);
    expect(vi.mocked(rpc).mock.calls.filter(([name]) => name === "get_group_ledger_metadata")).toHaveLength(1);
    expect(useAppStore.getState().expenseDetails[EXPENSE]).toMatchObject({
      expense: { currentVersionNo: 2 },
      current: { versionNo: 2, title: nextContent.title },
    });
    expect(useAppStore.getState().reads[expenseReadKey(EXPENSE)]).toEqual({ status: "ready" });
  });

  it("settles on the folded version when the history already holds a newer one", async () => {
    const next = { ...initial, seq: 4, versionNo: 2 };
    vi.mocked(loadExpenseHistory).mockResolvedValueOnce({
      versions: [initial, next],
      contents: new Map([
        [1, initialContent],
        [2, content("Almoço em grupo")],
      ]),
      contentHashes: new Map(),
      chainValid: true,
    });

    await loadExpense(EXPENSE);

    expect(loadExpenseHistory).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().expenseDetails[EXPENSE]?.expense.currentVersionNo).toBe(1);
  });

  it("fails with invalid_wire instead of re-reading when a folded version arrives without money", async () => {
    vi.mocked(loadExpenseHistory).mockResolvedValueOnce({
      versions: [{ ...initial, money: null }],
      contents: new Map([[1, initialContent]]),
      contentHashes: new Map(),
      chainValid: true,
    });

    await expect(loadExpense(EXPENSE)).rejects.toMatchObject({ code: "invalid_wire" });

    expect(loadExpenseHistory).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().expenseDetails[EXPENSE]).toBeUndefined();
  });

  it("fails with invalid_wire when the re-read still omits a version the fold records", async () => {
    const next = { ...initial, seq: 4, versionNo: 2 };
    vi.mocked(loadLedger).mockResolvedValue(ledgerOf(GROUP, null, [next]));
    vi.mocked(loadExpenseHistory).mockResolvedValue({
      versions: [initial],
      contents: new Map([[1, initialContent]]),
      contentHashes: new Map(),
      chainValid: true,
    });

    await expect(loadExpense(EXPENSE)).rejects.toMatchObject({
      code: "invalid_wire",
      cause: "The history read does not attest the versions the fold records",
    });

    expect(loadExpenseHistory).toHaveBeenCalledTimes(2);
    expect(useAppStore.getState().expenseDetails[EXPENSE]).toBeUndefined();
  });

  it("keeps the recorded head a newer projection published when an older detail read settles late", async () => {
    await loadExpense(EXPENSE);
    const next = { ...initial, seq: 4, versionNo: 2 };
    const nextContent = content("Almoço em grupo");
    const stale = Promise.withResolvers<ExpenseHistory>();
    const followUp = Promise.withResolvers<ExpenseHistory>();
    const syncCalls = vi.mocked(loadLedger).mock.calls.length;
    vi.mocked(loadLedger).mockResolvedValueOnce(ledgerOf(GROUP));
    vi.mocked(loadExpenseHistory).mockReturnValueOnce(stale.promise).mockReturnValueOnce(followUp.promise);
    const olderRead = loadExpense(EXPENSE);
    await vi.waitFor(() => expect(vi.mocked(loadLedger).mock.calls.length).toBe(syncCalls + 1), { interval: 5 });
    vi.mocked(loadLedger).mockResolvedValue(ledgerOf(GROUP, null, [next]));

    await readGroup(GROUP);
    await vi.waitFor(() => expect(useAppStore.getState().expenseHealth[EXPENSE]?.lastRecordedVersionNo).toBe(2), {
      interval: 5,
    });

    stale.resolve({
      versions: [initial],
      contents: new Map([[1, initialContent]]),
      contentHashes: new Map(),
      chainValid: true,
    });
    await olderRead;
    expect(useAppStore.getState().expenseHealth[EXPENSE]).toMatchObject({ lastRecordedVersionNo: 2 });
    expect(useAppStore.getState().expenseDetails[EXPENSE]?.expense.currentVersionNo).toBe(1);

    followUp.resolve({
      versions: [initial, next],
      contents: new Map([
        [1, initialContent],
        [2, nextContent],
      ]),
      contentHashes: new Map(),
      chainValid: true,
    });
    await vi.waitFor(() => expect(useAppStore.getState().expenseDetails[EXPENSE]?.expense.currentVersionNo).toBe(2), {
      interval: 5,
    });
    expect(useAppStore.getState().expenseHealth[EXPENSE]).toMatchObject({ lastRecordedVersionNo: 2, chainValid: true });
  });
  it("does not refresh an open detail when the older projection loses publication", async () => {
    const next = { ...initial, seq: 4, versionNo: 2 };
    vi.mocked(loadLedger).mockResolvedValue(ledgerOf(GROUP, null, [next]));
    vi.mocked(loadContentVersions).mockResolvedValue([
      { groupId: GROUP, expenseId: EXPENSE, versionNo: 2, content: initialContent },
    ]);
    vi.mocked(loadExpenseHistory).mockResolvedValue({
      versions: [initial, next],
      contents: new Map([
        [1, initialContent],
        [2, initialContent],
      ]),
      contentHashes: new Map(),
      chainValid: true,
    });
    await loadExpense(EXPENSE);
    await readGroup(GROUP);
    vi.clearAllMocks();
    vi.mocked(loadLedger).mockResolvedValue(ledgerOf(GROUP));

    await readGroup(GROUP);

    expect(useAppStore.getState().ledgerRead[GROUP]).toEqual({ kind: "ready", lastSeq: 4 });
    expect(useAppStore.getState().expenseDetails[EXPENSE]?.expense.currentVersionNo).toBe(2);
    expect(rpc).not.toHaveBeenCalledWith("get_ledger_expense_context", expect.anything(), expect.any(Function));
  });

  it("publishes a void and evicts an absent payment from open settlement details", async () => {
    const payment = paymentFact();
    const absent = { ...payment, seq: 5, settlementId: "absent", operationId: "other-operation" };
    const voided: DecryptedFact = {
      kind: "settlement_void",
      seq: 6,
      groupId: GROUP,
      settlementId: payment.settlementId,
      authorId: ME_ID,
      authorGeneration: 1,
      signatureValid: true,
      createdAt: AT,
    };
    vi.mocked(loadLedger).mockResolvedValue(
      ledgerOf(GROUP, null, [payment, { ...absent, money: { v: 1, amountCents: 100, allowOverpay: false } }]),
    );
    await loadSettlement(payment.settlementId, GROUP);
    await loadSettlement(absent.settlementId, GROUP);
    expect(useAppStore.getState().settlementDetails[payment.settlementId]?.status).toBe("confirmed");
    expect(useAppStore.getState().settlementDetails[absent.settlementId]?.status).toBe("confirmed");
    vi.mocked(loadLedger).mockResolvedValue(ledgerOf(GROUP, null, [payment, voided]));

    await readGroup(GROUP);

    await vi.waitFor(
      () => {
        const state = useAppStore.getState();
        expect(state.settlementDetails[payment.settlementId]).toMatchObject({ status: "voided", voidedBy: ME_ID });
        expect(state.settlementDetails[absent.settlementId]).toBeUndefined();
        expect(state.reads[settlementReadKey(absent.settlementId)]).toEqual({
          status: "error",
          code: "settlement_not_found",
        });
      },
      { interval: 5 },
    );
    expect(rpc).not.toHaveBeenCalledWith("get_ledger_settlement_group", expect.anything(), expect.any(Function));
  });

  it("reads no settlement detail that was never opened", async () => {
    vi.mocked(loadLedger).mockResolvedValue(ledgerOf(GROUP, null, [paymentFact()]));

    await readGroup(GROUP);

    expect(useAppStore.getState().settlementDetails).toEqual({});
    expect(rpc).not.toHaveBeenCalledWith("get_ledger_settlement_group", expect.anything(), expect.any(Function));
  });
});

describe("settlement details", () => {
  it("publishes the settlement the fold records and marks its read ready", async () => {
    vi.mocked(loadLedger).mockResolvedValueOnce(ledgerOf(GROUP, null, [paymentFact()]));

    await loadSettlement("payment", GROUP);

    expect(useAppStore.getState().settlementDetails.payment).toMatchObject({
      id: "payment",
      fromKind: "user",
      fromId: PEER,
      toUserId: ME_ID,
      amountCents: 300,
      status: "confirmed",
    });
    expect(useAppStore.getState().reads[settlementReadKey("payment")]).toEqual({ status: "ready" });
  });

  it("never publishes when the auth generation changes mid-read", async () => {
    const pending = Promise.withResolvers<CachedGroupLedger>();
    vi.mocked(loadLedger).mockReturnValueOnce(pending.promise);

    const running = loadSettlement("payment", GROUP);
    startNewSession();
    pending.resolve(ledgerOf(GROUP, null, [paymentFact()]));
    await running;

    expect(useAppStore.getState().settlementDetails.payment).toBeUndefined();
    expect(useAppStore.getState().reads[settlementReadKey("payment")]).toEqual({ status: "loading" });
  });

  it("removes the cached detail and exposes the error on settlement_not_found", async () => {
    vi.mocked(loadLedger).mockResolvedValueOnce(ledgerOf(GROUP, null, [paymentFact()]));
    await loadSettlement("payment", GROUP);
    expect(useAppStore.getState().settlementDetails.payment).toBeDefined();
    vi.mocked(loadLedger).mockResolvedValueOnce(ledgerOf(GROUP));

    await expect(loadSettlement("payment", GROUP)).rejects.toBeInstanceOf(RequestError);

    expect(useAppStore.getState().settlementDetails.payment).toBeUndefined();
    expect(useAppStore.getState().reads[settlementReadKey("payment")]).toEqual({
      status: "error",
      code: "settlement_not_found",
    });
  });

  it("removes the cached detail on not_a_member denials", async () => {
    vi.mocked(loadLedger).mockResolvedValueOnce(ledgerOf(GROUP, null, [paymentFact()]));
    await loadSettlement("payment", GROUP);
    expect(useAppStore.getState().settlementDetails.payment).toBeDefined();
    vi.mocked(rpc).mockRejectedValueOnce(new RequestError("not_a_member"));

    await expect(loadSettlement("payment")).rejects.toBeInstanceOf(RequestError);

    expect(useAppStore.getState().settlementDetails.payment).toBeUndefined();
    expect(useAppStore.getState().reads[settlementReadKey("payment")]).toEqual({
      status: "error",
      code: "not_a_member",
    });
  });

  it("keeps the cached detail behind a retry warning on network failure", async () => {
    vi.mocked(loadLedger).mockResolvedValueOnce(ledgerOf(GROUP, null, [paymentFact()]));
    await loadSettlement("payment", GROUP);
    const cached = useAppStore.getState().settlementDetails.payment;
    expect(cached).toBeDefined();
    vi.mocked(loadLedger).mockRejectedValueOnce(new RequestError("network"));

    await expect(loadSettlement("payment", GROUP)).rejects.toBeInstanceOf(RequestError);

    expect(useAppStore.getState().settlementDetails.payment).toBe(cached);
    expect(useAppStore.getState().reads[settlementReadKey("payment")]).toEqual({ status: "error", code: "network" });
  });

  it("shares one in-flight read among concurrent callers", async () => {
    const pending = Promise.withResolvers<CachedGroupLedger>();
    vi.mocked(loadLedger)
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(ledgerOf(GROUP, null, [paymentFact()]));

    const first = loadSettlement("payment", GROUP);
    const second = loadSettlement("payment", GROUP);
    const third = loadSettlement("payment", GROUP);
    expect(third).toBe(second);

    pending.resolve(ledgerOf(GROUP, null, [paymentFact()]));
    await Promise.all([first, second, third]);

    expect(loadLedger).toHaveBeenCalledTimes(2);
    expect(useAppStore.getState().settlementDetails.payment).toBeDefined();
  });

  it("keeps an open settlement detail without re-reading it when the refreshed fold agrees", async () => {
    vi.mocked(loadLedger).mockResolvedValue(ledgerOf(GROUP, null, [paymentFact()]));
    await loadSettlement("payment", GROUP);
    const detail = useAppStore.getState().settlementDetails.payment;
    expect(detail?.status).toBe("confirmed");
    vi.clearAllMocks();

    await readGroup(GROUP);

    expect(useAppStore.getState().settlementDetails.payment).toBe(detail);
    expect(loadLedger).toHaveBeenCalledTimes(1);
    expect(rpc).not.toHaveBeenCalledWith("get_ledger_settlement_group", expect.anything(), expect.any(Function));
  });

  it("re-reads an open settlement the refreshed fold voids and publishes it as voided", async () => {
    vi.mocked(loadLedger).mockResolvedValue(ledgerOf(GROUP, null, [paymentFact()]));
    await loadSettlement("payment", GROUP);
    expect(useAppStore.getState().settlementDetails.payment?.status).toBe("confirmed");
    const voided: DecryptedFact = {
      kind: "settlement_void",
      seq: 5,
      groupId: GROUP,
      settlementId: "payment",
      authorId: ME_ID,
      authorGeneration: 1,
      signatureValid: true,
      createdAt: AT,
    };
    vi.mocked(loadLedger).mockResolvedValue(ledgerOf(GROUP, null, [paymentFact(), voided]));

    await readGroup(GROUP);

    await vi.waitFor(
      () =>
        expect(useAppStore.getState().settlementDetails.payment).toMatchObject({
          status: "voided",
          voidedBy: ME_ID,
        }),
      { interval: 5 },
    );
  });
});
