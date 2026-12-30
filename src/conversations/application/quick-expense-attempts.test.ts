// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { DmBuild, DmExpenseSend, QuickSplitForm } from "../domain/quick-expense";
import { isExpenseRecorded } from "@/expenses/application/save-expense";
import { readGroup } from "@/groups/application/read-group";
import { clearAttemptIds } from "@/ledger/infrastructure/attempt-storage";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import type { MutationAck } from "@/ledger/domain/mutation-ack";
import { ledgerWithExpense } from "@/test/landed-ledger";
import {
  clearSettledDmAttempt,
  confirmDmAttempt,
  dmAttemptScope,
  dmCreateStatus,
  dmPendingView,
  endLandedDmAttempts,
  splitAttempts,
  type DmAttemptOutcome,
} from "./quick-expense-attempts";
import { startNewSession } from "@/shared/backend/session";
import { getSupabaseStorageNamespace } from "@/shared/backend/storage-namespace";

vi.mock("@/groups/application/read-group", () => ({ readGroup: vi.fn(async () => undefined) }));
vi.mock("@/expenses/application/save-expense", () => ({ isExpenseRecorded: vi.fn() }));

type Send = (input: DmExpenseSend & { clientId: string }) => Promise<MutationAck>;

const sent: DmExpenseSend = {
  groupId: "dm-1",
  header: {
    occurredOn: "2026-01-10",
    title: "Pizza",
    merchantName: null,
    expenseType: "single_amount",
    totalCents: 10000,
    serviceFeeBasisPoints: 0,
    fixedFeeCents: 0,
    discountCents: 0,
  },
  payload: { items: [], participants: [], shares: [], payers: [], itemAssignments: null },
};

const dearer: DmExpenseSend = { ...sent, header: { ...sent.header, totalCents: 12000 } };

const form: QuickSplitForm = {
  title: "Pizza",
  totalCents: 10000,
  payerId: "me-1",
  mode: "equal",
  included: ["me-1", "bob-1"],
  basisPointsById: { "me-1": 5000, "bob-1": 5000 },
  centsById: { "me-1": 5000, "bob-1": 5000 },
};

const ack: MutationAck = { groupId: "dm-1", ledgerVersion: 1, eventId: 1, expenseId: "exp-1" };
const saved: DmAttemptOutcome = { kind: "saved", expenseId: "exp-1" };
const notice = "Essa conta já estava salva. Confira os valores.";
const scope = dmAttemptScope("me-1", "dm-1");

function failThenAck(error: Error): Mock<Send> {
  return vi.fn<Send>().mockRejectedValueOnce(error).mockResolvedValueOnce(ack);
}

function confirmSplit(send: Send, build: () => DmBuild = () => ({ sent }), view = form) {
  return confirmDmAttempt({ kind: "dm-split", store: splitAttempts, scope, view, build, send });
}

const statusOf = () => dmCreateStatus(splitAttempts.getState().entries[scope]);

describe("confirmDmAttempt", () => {
  beforeEach(() => {
    splitAttempts.setState({ entries: {} });
    clearAttemptIds();
  });

  it("saves the request and returns the expense id", async () => {
    expect(await confirmSplit(vi.fn<Send>().mockResolvedValue(ack))).toEqual(saved);
    expect(statusOf()).toBe("confirmed");
  });

  it("keeps an unknown outcome and retries it with the same request and view", async () => {
    const send = failThenAck(new RequestError("network"));
    const build = vi.fn((): DmBuild => ({ sent }));

    expect(await confirmSplit(send, build)).toEqual({ kind: "unresolved" });
    expect(dmPendingView(splitAttempts.getState().entries[scope])).toEqual({
      view: form,
      status: "unknown",
    });

    expect(await confirmSplit(send, build, { ...form, totalCents: 12000 })).toEqual(saved);
    expect(build).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
  });

  describe("when the retry of an unanswered bill is refused", () => {
    const loseThenRefuse = () =>
      vi
        .fn<Send>()
        .mockRejectedValueOnce(new RequestError("network"))
        .mockRejectedValueOnce(new RequestError("dm_closed"));

    it("reports it saved when the first send was stored", async () => {
      vi.mocked(isExpenseRecorded).mockResolvedValueOnce(true);
      const send = loseThenRefuse();
      await confirmSplit(send);

      const { clientId } = send.mock.calls[0][0];
      expect(await confirmSplit(send)).toEqual({ kind: "saved", expenseId: clientId });
      expect(isExpenseRecorded).toHaveBeenLastCalledWith(clientId);
      expect(statusOf()).toBe("confirmed");
    });

    it("says why when the server does not hold it", async () => {
      vi.mocked(isExpenseRecorded).mockResolvedValueOnce(false);
      const send = loseThenRefuse();
      await confirmSplit(send);

      expect(await confirmSplit(send)).toEqual({
        kind: "refused",
        message: requestErrorMessage(new RequestError("dm_closed")),
      });
    });

    it("gives its id to the next bill, so the first send cannot be stored next to it", async () => {
      vi.mocked(isExpenseRecorded).mockResolvedValueOnce(false);
      const send = loseThenRefuse().mockResolvedValue(ack);
      await confirmSplit(send);
      await confirmSplit(send);
      clearSettledDmAttempt(splitAttempts, scope);

      expect(await confirmSplit(send, () => ({ sent: dearer }))).toEqual(saved);
      expect(await confirmSplit(send, () => ({ sent: dearer }))).toEqual(saved);
      const [[first], , [second], [third]] = send.mock.calls;
      expect(second).toEqual({ ...dearer, clientId: first.clientId });
      expect(third.clientId).not.toBe(first.clientId);
    });

    it("says that the first send was stored when it got there before the bill that took its id", async () => {
      vi.mocked(isExpenseRecorded).mockResolvedValueOnce(false);
      const send = loseThenRefuse()
        .mockRejectedValueOnce(new RequestError("network"))
        .mockResolvedValueOnce({ ...ack, eventId: null });
      await confirmSplit(send);
      await confirmSplit(send);

      expect(await confirmSplit(send, () => ({ sent: dearer }))).toEqual({ kind: "unresolved" });
      // The ledger shows the first one, which must not pass for the bill on the form.
      endLandedDmAttempts(ledgerWithExpense("dm-1", send.mock.calls[0][0].clientId));
      expect(statusOf()).toBe("unknown");
      expect(await confirmSplit(send)).toEqual({ ...saved, notice });
      expect(statusOf()).toBe("confirmed");
    });

    it("looks for the first send again when the bill that took its id is refused", async () => {
      vi.mocked(isExpenseRecorded).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
      const send = loseThenRefuse().mockRejectedValueOnce(new RequestError("dm_closed"));
      await confirmSplit(send);
      await confirmSplit(send);

      const { clientId } = send.mock.calls[0][0];
      expect(await confirmSplit(send, () => ({ sent: dearer }))).toEqual({
        kind: "saved",
        expenseId: clientId,
        notice,
      });
    });

    it("keeps it as it was sent when it cannot be read", async () => {
      vi.mocked(isExpenseRecorded).mockRejectedValueOnce(new RequestError("write_unconfirmed"));
      const send = loseThenRefuse().mockResolvedValueOnce(ack);
      await confirmSplit(send);
      expect(await confirmSplit(send)).toEqual({ kind: "unresolved" });
      expect(statusOf()).toBe("unknown");

      expect(await confirmSplit(send, () => ({ sent: dearer }))).toEqual(saved);
      expect(send.mock.calls[2]).toEqual(send.mock.calls[0]);
    });
  });

  it("keeps a refused request's client id when the ledger did not reject it", async () => {
    const send = failThenAck(new RequestError("group_locked"));
    const build = vi.fn((): DmBuild => ({ sent }));

    expect(await confirmSplit(send, build)).toEqual({
      kind: "refused",
      message: requestErrorMessage(new RequestError("group_locked")),
    });
    expect(await confirmSplit(send, build)).toEqual(saved);
    expect(build).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][0].clientId).toBe(send.mock.calls[0][0].clientId);
  });

  it.each(["fact_rejected", "expense_deleted"] as const)(
    "starts a request answered with %s over with a new client id",
    async (code) => {
      const send = failThenAck(new RequestError(code));
      const build = vi.fn((): DmBuild => ({ sent }));

      expect(await confirmSplit(send, build)).toEqual({
        kind: "refused",
        message: requestErrorMessage(new RequestError(code)),
      });
      expect(await confirmSplit(send, build)).toEqual(saved);
      expect(send.mock.calls[1][0].clientId).not.toBe(send.mock.calls[0][0].clientId);
    },
  );

  it("starts a different bill over with a new client id", async () => {
    const send = failThenAck(new RequestError("invalid_payload"));

    await confirmSplit(send);
    expect(await confirmSplit(send, () => ({ sent: dearer }))).toEqual(saved);
    expect(send.mock.calls[1][0].clientId).not.toBe(send.mock.calls[0][0].clientId);
  });

  it("keeps the client id when the same bill is redone on another day", async () => {
    const send = failThenAck(new RequestError("invalid_payload"));
    const nextDay: DmExpenseSend = { ...sent, header: { ...sent.header, occurredOn: "2026-01-11" } };

    await confirmSplit(send);
    expect(await confirmSplit(send, () => ({ sent: nextDay }))).toEqual(saved);
    expect(send.mock.calls[1][0].clientId).toBe(send.mock.calls[0][0].clientId);
  });

  it("starts the next request over with a new client id once one is saved", async () => {
    const send = vi.fn<Send>().mockResolvedValue(ack);

    expect(await confirmSplit(send)).toEqual(saved);
    clearSettledDmAttempt(splitAttempts, scope);
    expect(await confirmSplit(send)).toEqual(saved);
    expect(send.mock.calls[1][0].clientId).not.toBe(send.mock.calls[0][0].clientId);
  });

  it("reuses the client id of an unacknowledged request after a reload", async () => {
    const send = failThenAck(new RequestError("network"));
    expect(await confirmSplit(send)).toEqual({ kind: "unresolved" });

    vi.resetModules();
    const reloaded = await import("./quick-expense-attempts");
    expect(
      await reloaded.confirmDmAttempt({
        store: reloaded.splitAttempts,
        kind: "dm-split",
        scope,
        view: form,
        build: () => ({ sent }),
        send,
      }),
    ).toEqual(saved);
    expect(send.mock.calls[1][0].clientId).toBe(send.mock.calls[0][0].clientId);
  });

  it("reuses the client id of a request left unanswered by the app from before discounts", async () => {
    const clientId = "4c0f7a86-3f0e-4a43-9f0e-2f0a4b8f2a11";
    const input =
      '{"groupId":"dm-1","header":{"occurredOn":"","title":"Pizza","merchantName":null,"expenseType":"single_amount",' +
      '"totalCents":10000,"serviceFeeBasisPoints":0,"fixedFeeCents":0},' +
      '"payload":{"items":[],"participants":[],"shares":[],"payers":[],"itemAssignments":null}}';
    localStorage.setItem(
      `dividimos-attempt-v1:dm-split:${getSupabaseStorageNamespace()}:me-1:dm-1`,
      JSON.stringify({ input, id: clientId }),
    );

    const send = vi.fn<Send>().mockResolvedValue(ack);
    expect(await confirmSplit(send)).toEqual(saved);
    expect(send.mock.calls[0][0].clientId).toBe(clientId);
  });

  it("does not send twice while a request is in flight", async () => {
    const send = vi.fn<Send>(() => Promise.withResolvers<MutationAck>().promise);

    void confirmSplit(send);
    expect(await confirmSplit(send)).toEqual({ kind: "unresolved" });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("marks in-flight work unknown on auth change and drops a late reply", async () => {
    const response = Promise.withResolvers<MutationAck>();
    const send = vi.fn<Send>().mockReturnValueOnce(response.promise).mockResolvedValueOnce(ack);
    const first = confirmSplit(send);

    startNewSession();
    expect(statusOf()).toBe("unknown");

    response.resolve(ack);
    expect(await first).toEqual({ kind: "unresolved" });
    expect(statusOf()).toBe("unknown");

    expect(await confirmSplit(send)).toEqual(saved);
    expect(send.mock.calls[1][0].clientId).toBe(send.mock.calls[0][0].clientId);
  });

  it("reports an unanswered request saved once the ledger holds it, and sends the same bill again as a new one", async () => {
    const send = failThenAck(new RequestError("network"));
    await confirmSplit(send);
    const [[{ clientId }]] = send.mock.calls;

    endLandedDmAttempts(ledgerWithExpense("dm-1", "another-expense"));
    endLandedDmAttempts(ledgerWithExpense("dm-1", clientId, false));
    expect(statusOf()).toBe("unknown");

    endLandedDmAttempts(ledgerWithExpense("dm-1", clientId));
    expect(statusOf()).toBe("confirmed");
    expect(await confirmSplit(send)).toEqual(saved);
    expect(send.mock.calls[1][0].clientId).not.toBe(clientId);
  });

  it("leaves a request still being sent to its own answer", async () => {
    const response = Promise.withResolvers<MutationAck>();
    const send = vi.fn<Send>().mockReturnValueOnce(response.promise);
    const first = confirmSplit(send);

    endLandedDmAttempts(ledgerWithExpense("dm-1", send.mock.calls[0][0].clientId));
    expect(statusOf()).toBe("confirming");

    response.resolve(ack);
    expect(await first).toEqual(saved);
  });

  it("keeps DM scopes separate", async () => {
    const response = Promise.withResolvers<MutationAck>();
    const send = vi.fn<Send>().mockReturnValueOnce(response.promise).mockResolvedValueOnce(ack);
    const first = confirmSplit(send);

    const other = confirmDmAttempt({
      kind: "dm-split",
      store: splitAttempts,
      scope: dmAttemptScope("me-1", "dm-2"),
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
    const send = failThenAck(new RequestError("network"));

    await confirmSplit(send);
    clearSettledDmAttempt(splitAttempts, scope);
    expect(statusOf()).toBe("unknown");

    await confirmSplit(send);
    clearSettledDmAttempt(splitAttempts, scope);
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

    it("reads the group once at the deadline, and reports the bill saved when the ledger already holds it", async () => {
      vi.mocked(readGroup).mockClear();
      const send = vi.fn<Send>(() => Promise.withResolvers<MutationAck>().promise);
      const first = confirmSplit(send);
      const [[{ clientId }]] = send.mock.calls;
      endLandedDmAttempts(ledgerWithExpense("dm-1", clientId));
      vi.mocked(readGroup).mockImplementationOnce(async (groupId) => {
        await vi.advanceTimersByTimeAsync(500);
        endLandedDmAttempts(ledgerWithExpense(groupId, clientId));
      });

      await vi.advanceTimersByTimeAsync(24_999);
      expect(readGroup).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(await first).toEqual({ kind: "unresolved" });
      expect(readGroup).toHaveBeenCalledExactlyOnceWith("dm-1");
      expect(statusOf()).toBe("confirmed");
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
