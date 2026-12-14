// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { QuickSplitForm } from "@/components/chat/quick-split-sheet";
import type { ChatExpenseResult } from "@/lib/chat-expense-parser";
import { emptyGroupLedgerState, type GroupLedgerState } from "@/lib/ledger/facts/fold";
import { LedgerError, ledgerErrorMessage } from "@/lib/sync/errors";
import {
  clearFrozenAttempts,
  clearSettledFrozenEntry,
  frozenAttemptScope,
  settleFrozenAttempts,
} from "@/lib/sync/frozen-attempts";
import type { MutationAck } from "@/types/ledger";
import {
  confirmDmAttempt,
  dmCreateStatus,
  dmPendingView,
  draftAttempts,
  splitAttempts,
  type DmAttemptOutcome,
  type DmBuild,
  type DmExpenseSend,
} from "./dm-create-attempts";

type Send = (input: DmExpenseSend & { clientId: string }) => Promise<MutationAck>;

const sent: DmExpenseSend = {
  groupId: "dm-1",
  header: {
    occurredOn: "2026-01-10", title: "Pizza", merchantName: null, expenseType: "single_amount",
    totalCents: 10000, serviceFeeBasisPoints: 0, fixedFeeCents: 0,
  },
  payload: { items: [], participants: [], shares: [], payers: [], itemAssignments: null },
};

const form: QuickSplitForm = {
  title: "Pizza", totalCents: 10000, splitMethod: "equal",
  myPercentage: "50", myFixedCents: 0, payerId: "me-1",
};

const ack: MutationAck = { groupId: "dm-1", ledgerVersion: 1, eventId: 1, expenseId: "exp-1" };
const saved: DmAttemptOutcome = { kind: "saved", expenseId: "exp-1" };
const scope = frozenAttemptScope("me-1", "dm-1");

function failThenAck(error: Error): Mock<Send> {
  return vi.fn<Send>().mockRejectedValueOnce(error).mockResolvedValueOnce(ack);
}

function confirmSplit(send: Send, build: () => DmBuild = () => ({ sent }), view = form) {
  return confirmDmAttempt({ store: splitAttempts, scope, view, build, send });
}

const draftView: ChatExpenseResult = {
  title: "Pizza", amountCents: 10000, expenseType: "single_amount", splitType: "equal",
  allocations: [], items: [], participants: [], payerHandle: null, merchantName: null, confidence: "high",
};

function confirmDraft(send: Send) {
  return confirmDmAttempt({ store: draftAttempts, scope, view: draftView, build: () => ({ sent }), send });
}

const statusOf = () => dmCreateStatus(splitAttempts.getState().entries[scope]);

function ledgerHolding(expenseId: string, valid: boolean): GroupLedgerState {
  const ledger = emptyGroupLedgerState("dm-1");
  ledger.expenses.set(expenseId, {
    creatorId: null, createdAt: null, v1AssignmentRoomId: null, lastVersionNo: 1,
    versions: [
      { versionNo: 1, seq: 1, authorId: "me-1", reason: valid ? null : "money_invalid", valid, lifecycle: "active" },
    ],
    current: null, invalidLatest: false, unsupported: false,
  });
  return ledger;
}

// Fresh module instance: re-hydrates persisted stores like an app reload. A static import would reuse the live one.
async function reloadDmAttempts() {
  vi.resetModules();
  return import("./dm-create-attempts");
}

describe("confirmDmAttempt", () => {
  beforeEach(() => {
    clearFrozenAttempts();
  });

  it("saves the request and returns the expense id", async () => {
    expect(await confirmSplit(vi.fn<Send>().mockResolvedValue(ack))).toEqual(saved);
    expect(statusOf()).toBe("confirmed");
  });

  it("retries an unknown outcome with the same request and view", async () => {
    const send = failThenAck(new LedgerError("network"));
    const build = vi.fn((): DmBuild => ({ sent }));

    expect(await confirmSplit(send, build)).toEqual({ kind: "unresolved" });
    expect(dmPendingView(splitAttempts.getState().entries[scope])).toEqual({
      view: form,
      status: "unknown",
    });

    expect(await confirmSplit(send, build)).toEqual(saved);
    expect(build).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
  });

  it("sends an edited amount after an unknown outcome as a new request with a new client id", async () => {
    const send = failThenAck(new LedgerError("network"));
    expect(await confirmSplit(send)).toEqual({ kind: "unresolved" });

    const changed: DmExpenseSend = { ...sent, header: { ...sent.header, totalCents: 12000 } };
    expect(await confirmSplit(send, () => ({ sent: changed }), { ...form, totalCents: 12000 })).toEqual(saved);
    expect(send.mock.calls[1][0]).toEqual({ ...changed, clientId: expect.any(String) });
    expect(send.mock.calls[1][0].clientId).not.toBe(send.mock.calls[0][0].clientId);
  });

  it("starts a refused request over with a new client id", async () => {
    const send = failThenAck(new LedgerError("invalid_payload"));
    const build = vi.fn((): DmBuild => ({ sent }));

    expect(await confirmSplit(send, build)).toEqual({
      kind: "refused",
      message: ledgerErrorMessage(new LedgerError("invalid_payload")),
    });
    expect(await confirmSplit(send, build)).toEqual(saved);
    expect(build).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][0].clientId).not.toBe(send.mock.calls[0][0].clientId);
  });

  it("does not send twice while a request is in flight", async () => {
    const send = vi.fn<Send>(() => Promise.withResolvers<MutationAck>().promise);

    void confirmSplit(send);
    expect(await confirmSplit(send)).toEqual({ kind: "unresolved" });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("resends an unknown request with its client id after a reload", async () => {
    const send = failThenAck(new LedgerError("network"));
    expect(await confirmSplit(send)).toEqual({ kind: "unresolved" });

    const reloaded = await reloadDmAttempts();
    const retry = vi.fn<Send>().mockResolvedValueOnce(ack);
    expect(
      await reloaded.confirmDmAttempt({
        store: reloaded.splitAttempts,
        scope,
        view: form,
        build: () => ({ sent }),
        send: retry,
      }),
    ).toEqual(saved);
    expect(retry.mock.calls[0][0].clientId).toBe(send.mock.calls[0][0].clientId);
  });

  it("turns a request still in flight at reload into an unknown one", async () => {
    void confirmSplit(vi.fn<Send>(() => Promise.withResolvers<MutationAck>().promise));

    const reloaded = await reloadDmAttempts();
    expect(dmCreateStatus(reloaded.splitAttempts.getState().entries[scope])).toBe("unknown");
  });

  it("resolves an unknown request as saved when the verified ledger already holds it", async () => {
    const send = failThenAck(new LedgerError("network"));
    expect(await confirmSplit(send)).toEqual({ kind: "unresolved" });

    settleFrozenAttempts("dm-1", ledgerHolding(send.mock.calls[0][0].clientId, true));
    expect(statusOf()).toBe("confirmed");
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("refuses an unknown request that the verified ledger rejected", async () => {
    const send = failThenAck(new LedgerError("network"));
    expect(await confirmSplit(send)).toEqual({ kind: "unresolved" });

    settleFrozenAttempts("dm-1", ledgerHolding(send.mock.calls[0][0].clientId, false));
    expect(splitAttempts.getState().entries[scope]).toEqual({
      state: "refused",
      message: ledgerErrorMessage(new LedgerError("fact_rejected")),
    });
    expect(statusOf()).toBe("error");
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("does not send again once the verified ledger holds the request", async () => {
    const send = failThenAck(new LedgerError("network"));
    expect(await confirmSplit(send)).toEqual({ kind: "unresolved" });

    settleFrozenAttempts("dm-1", ledgerHolding(send.mock.calls[0][0].clientId, true));
    expect(await confirmSplit(send)).toEqual({ kind: "unresolved" });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("does not send a settled draft again once the verified ledger holds it", async () => {
    const send = failThenAck(new LedgerError("network"));
    expect(await confirmDraft(send)).toEqual({ kind: "unresolved" });

    settleFrozenAttempts("dm-1", ledgerHolding(send.mock.calls[0][0].clientId, true));
    expect(await confirmDraft(send)).toEqual({ kind: "unresolved" });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("clears the entry on sign-out and drops a late reply", async () => {
    const response = Promise.withResolvers<MutationAck>();
    const send = vi.fn<Send>().mockReturnValueOnce(response.promise).mockResolvedValueOnce(ack);
    const first = confirmSplit(send);

    clearFrozenAttempts();
    expect(splitAttempts.getState().entries[scope]).toBeUndefined();

    response.resolve(ack);
    expect(await first).toEqual({ kind: "unresolved" });
    expect(splitAttempts.getState().entries[scope]).toBeUndefined();

    expect(await confirmSplit(send)).toEqual(saved);
    expect(send.mock.calls[1][0].clientId).not.toBe(send.mock.calls[0][0].clientId);
  });

  it("keeps DM scopes separate", async () => {
    const response = Promise.withResolvers<MutationAck>();
    const send = vi.fn<Send>().mockReturnValueOnce(response.promise).mockResolvedValueOnce(ack);
    const first = confirmSplit(send);

    const other = confirmDmAttempt({
      store: splitAttempts,
      scope: frozenAttemptScope("me-1", "dm-2"),
      view: form,
      build: () => ({ sent }),
      send,
    });
    expect(await other).toEqual(saved);
    expect(statusOf()).toBe("confirming");

    response.resolve(ack);
    expect(await first).toEqual(saved);
  });

  it("clears settled entries and keeps unknown ones", async () => {
    const send = failThenAck(new LedgerError("network"));

    await confirmSplit(send);
    clearSettledFrozenEntry(splitAttempts, scope);
    expect(statusOf()).toBe("unknown");

    await confirmSplit(send);
    clearSettledFrozenEntry(splitAttempts, scope);
    expect(statusOf()).toBe("idle");
  });

  it("returns redirects without writing and records build errors as refused", async () => {
    const send = vi.fn<Send>();

    expect(await confirmSplit(send, () => ({ redirect: "/app/bill/new" }))).toEqual({
      kind: "redirect",
      url: "/app/bill/new",
    });
    expect(splitAttempts.getState().entries[scope]).toBeUndefined();

    expect(await confirmSplit(send, () => ({ error: "Escolha quem pagou." }))).toEqual({
      kind: "refused",
      message: "Escolha quem pagou.",
    });
    expect(statusOf()).toBe("error");
    expect(send).not.toHaveBeenCalled();
  });

  describe("write deadline", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("yields an unknown outcome at 25 seconds and not before", async () => {
      const send = vi.fn<Send>(() => Promise.withResolvers<MutationAck>().promise);
      let outcome: DmAttemptOutcome | undefined;
      void confirmSplit(send).then((result) => {
        outcome = result;
      });

      await vi.advanceTimersByTimeAsync(24_999);
      expect(outcome).toBeUndefined();
      expect(statusOf()).toBe("confirming");

      await vi.advanceTimersByTimeAsync(1);
      expect(outcome).toEqual({ kind: "unresolved" });
      expect(statusOf()).toBe("unknown");
    });

    it("keeps a write that settles at 24 seconds", async () => {
      const response = Promise.withResolvers<MutationAck>();
      const send = vi.fn<Send>().mockReturnValueOnce(response.promise);
      const first = confirmSplit(send);

      await vi.advanceTimersByTimeAsync(24_000);
      response.resolve(ack);

      expect(await first).toEqual(saved);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(statusOf()).toBe("confirmed");
    });

    it("does not start a new attempt when an expired write lands late", async () => {
      const response = Promise.withResolvers<MutationAck>();
      const send = vi.fn<Send>().mockReturnValueOnce(response.promise).mockResolvedValueOnce(ack);
      const first = confirmSplit(send);

      await vi.advanceTimersByTimeAsync(25_000);
      expect(await first).toEqual({ kind: "unresolved" });

      response.resolve(ack);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(send).toHaveBeenCalledTimes(1);
      expect(statusOf()).toBe("unknown");

      expect(await confirmSplit(send)).toEqual(saved);
      expect(send).toHaveBeenCalledTimes(2);
      expect(send.mock.calls[1][0].clientId).toBe(send.mock.calls[0][0].clientId);
    });
  });
});
