import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SettlementFoldEntry } from "@/ledger/domain/fold";
import { startNewSession } from "@/shared/backend/session";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { ledgerWithPayment } from "@/test/landed-ledger";
import { me } from "@/test/store-fixtures";
import {
  endLandedMemberPayments,
  onMemberPaymentLanded,
  sendMemberPayment,
  unansweredPayment,
} from "./landed-payments";

const GROUP = "group-1";
const toBob = (operationId: string, amountCents = 1488) => ({
  operationId,
  groupId: GROUP,
  fromId: me.id,
  toUserId: "user-bob",
  amountCents,
  allowOverpay: false,
});
const unansweredPaymentId = (pair: Parameters<typeof unansweredPayment>[0]) =>
  unansweredPayment(pair)?.operationId ?? null;
const announced = vi.fn();
let stopAnnouncing: () => void;

function publish(operationId: string, entry: Partial<SettlementFoldEntry> = {}) {
  endLandedMemberPayments(
    ledgerWithPayment(GROUP, {
      operationId,
      authorId: me.id,
      toUserId: "user-bob",
      amountCents: 1488,
      ...entry,
    }),
  );
}

function failWith(operationId: string, error: Error) {
  return expect(sendMemberPayment(toBob(operationId), () => Promise.reject(error))).rejects.toBe(error);
}

const loseAnswer = (operationId: string) => failWith(operationId, new RequestError("network"));

beforeEach(() => {
  announced.mockReset();
  useAppStore.getState().reset();
  useAppStore.setState({ me });
  stopAnnouncing = onMemberPaymentLanded(announced);
});

afterEach(() => stopAnnouncing());

describe("a payment whose answer was lost", () => {
  it("is announced once as the ledger holds it, and a Pix code copied since is still asked about", async () => {
    const copy = { groupId: GROUP, counterpartyId: "user-bob", copiedAt: "2026-01-02T11:00:00Z" };
    useAppStore.getState().noteCopiedPix(copy);
    await loseAnswer("lost");

    publish("another-payment");
    expect(announced).not.toHaveBeenCalled();

    publish("lost");
    publish("lost");
    expect(announced).toHaveBeenCalledExactlyOnceWith({
      operationId: "lost",
      groupId: GROUP,
      fromId: "user-1",
      toUserId: "user-bob",
      amountCents: 1488,
    });
    expect(useAppStore.getState().copiedPix).toMatchObject([copy]);
  });

  it("is still announced after a retry with another amount was refused", async () => {
    await loseAnswer("changed");
    await failWith("changed", new RequestError("invalid_argument"));

    publish("changed");
    expect(announced).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ operationId: "changed", amountCents: 1488 }),
    );
  });

  it("is left to its own answer while it is sent again", async () => {
    await loseAnswer("resent");
    const answer = Promise.withResolvers<string>();
    const sending = sendMemberPayment(toBob("resent"), () => answer.promise);
    publish("resent");
    answer.resolve("ack");

    await expect(sending).resolves.toBe("ack");
    publish("resent");
    expect(announced).not.toHaveBeenCalled();
  });

  it("is not announced by an older send failing while a newer one of the same payment runs", async () => {
    const older = Promise.withResolvers<string>();
    const newer = Promise.withResolvers<string>();
    const first = sendMemberPayment(toBob("twice"), () => older.promise);
    const second = sendMemberPayment(toBob("twice"), () => newer.promise);
    older.reject(new RequestError("network"));
    await expect(first).rejects.toMatchObject({ code: "network" });
    publish("twice");
    expect(announced).not.toHaveBeenCalled();

    newer.reject(new RequestError("network"));
    await expect(second).rejects.toMatchObject({ code: "network" });
    publish("twice");
    expect(announced).toHaveBeenCalledTimes(1);
  });

  it("is announced after the session ended while it was still being sent, and only once", async () => {
    const answer = Promise.withResolvers<string>();
    const sending = sendMemberPayment(toBob("cut-off"), () => answer.promise);
    startNewSession();
    publish("cut-off");
    expect(announced).toHaveBeenCalledTimes(1);

    answer.reject(new RequestError("unauthenticated"));
    await expect(sending).rejects.toMatchObject({ code: "unauthenticated" });
    publish("cut-off");
    expect(announced).toHaveBeenCalledTimes(1);
  });

  it("is left to the send that runs now when one from an ended session fails", async () => {
    const older = Promise.withResolvers<string>();
    const newer = Promise.withResolvers<string>();
    const first = sendMemberPayment(toBob("sent-again"), () => older.promise);
    startNewSession();
    const second = sendMemberPayment(toBob("sent-again"), () => newer.promise);
    older.reject(new RequestError("unauthenticated"));
    await expect(first).rejects.toMatchObject({ code: "unauthenticated" });
    publish("sent-again");
    expect(announced).not.toHaveBeenCalled();

    newer.resolve("ack");
    await expect(second).resolves.toBe("ack");
  });

  it("stays held until someone can be told", async () => {
    await loseAnswer("nobody-listening");
    stopAnnouncing();
    publish("nobody-listening");

    stopAnnouncing = onMemberPaymentLanded(announced);
    publish("nobody-listening");
    expect(announced).toHaveBeenCalledTimes(1);
  });

  it.each<[string, Partial<SettlementFoldEntry>]>([
    ["undone", { voided: true }],
    ["rejected", { valid: false, reason: "settlement_overpay" }],
    ["recorded by another account", { authorId: "user-bob" }],
  ])("is not announced when the ledger shows it %s", async (label, entry) => {
    await loseAnswer(label);
    publish(label, entry);
    expect(announced).not.toHaveBeenCalled();
  });
});

describe("the payment a new try has to resend", () => {
  const pair = (toUserId: string, groupId: string) => ({
    groupId,
    fromId: me.id,
    toUserId,
    amountCents: 1488,
    allowOverpay: false,
  });
  const lose = (toUserId: string, groupId: string) =>
    sendMemberPayment({ operationId: `${groupId}:${toUserId}`, ...pair(toUserId, groupId) }, () =>
      Promise.reject(new RequestError("network")),
    ).catch(() => undefined);

  it("is the unanswered one of the same two people, whoever else was paid since", async () => {
    await lose("user-ana", "group-pairs");
    await lose("user-bia", "group-pairs");

    expect(unansweredPaymentId(pair("user-ana", "group-pairs"))).toBe("group-pairs:user-ana");
    expect(unansweredPaymentId(pair("user-bia", "group-pairs"))).toBe("group-pairs:user-bia");
    expect(unansweredPaymentId(pair("user-ana", "group-other"))).toBeNull();
    expect(unansweredPaymentId({ groupId: "group-pairs", fromId: "user-ana", toUserId: me.id })).toBeNull();

    useAppStore.setState({ me: { ...me, id: "user-second" } });
    expect(unansweredPaymentId(pair("user-ana", "group-pairs"))).toBeNull();
  });

  it("keeps the amount it was sent with, or the last one it was tried with", async () => {
    const debt = pair("user-ana", "group-amounts");
    await lose("user-ana", "group-amounts");
    expect(unansweredPayment(debt)).toEqual({
      operationId: "group-amounts:user-ana",
      amountCents: 1488,
      allowOverpay: false,
    });

    await sendMemberPayment(
      { operationId: "group-amounts:user-ana", ...debt, amountCents: 2000, allowOverpay: true },
      () => Promise.reject(new RequestError("network")),
    ).catch(() => undefined);
    expect(unansweredPayment(debt)).toEqual({
      operationId: "group-amounts:user-ana",
      amountCents: 2000,
      allowOverpay: true,
    });
  });

  it("is not one sent from another bill's page", async () => {
    await sendMemberPayment({ operationId: "from-bill-a", ...pair("user-ana", "group-bills"), billId: "bill-a" }, () =>
      Promise.reject(new RequestError("network")),
    ).catch(() => undefined);

    expect(unansweredPaymentId({ ...pair("user-ana", "group-bills"), billId: "bill-b" })).toBeNull();
    expect(unansweredPaymentId({ ...pair("user-ana", "group-bills"), billId: "bill-a" })).toBe("from-bill-a");
    expect(unansweredPaymentId(pair("user-ana", "group-bills"))).toBe("from-bill-a");
  });

  it("is resent from any bill's page when it was not sent from one", async () => {
    await lose("user-ana", "group-unbilled");

    expect(unansweredPaymentId({ ...pair("user-ana", "group-unbilled"), billId: "bill-b" })).toBe(
      "group-unbilled:user-ana",
    );
  });

  it("is not one still being sent, which the balance already counts, until its answer is lost", async () => {
    const answer = Promise.withResolvers<string>();
    const sending = sendMemberPayment({ operationId: "slow", ...pair("user-ana", "group-slow") }, () => answer.promise);
    expect(unansweredPaymentId(pair("user-ana", "group-slow"))).toBeNull();

    answer.reject(new RequestError("network"));
    await expect(sending).rejects.toMatchObject({ code: "network" });
    expect(unansweredPaymentId(pair("user-ana", "group-slow"))).toBe("slow");
  });

  it("is not one the ledger showed before its answer was lost, and that one is still announced", async () => {
    const answer = Promise.withResolvers<string>();
    const sending = sendMemberPayment(
      { operationId: "shown", ...pair("user-ana", "group-shown") },
      () => answer.promise,
    );
    const read = ledgerWithPayment("group-shown", {
      operationId: "shown",
      authorId: me.id,
      toUserId: "user-ana",
      amountCents: 1488,
    });
    endLandedMemberPayments(read);
    answer.reject(new RequestError("network"));
    await expect(sending).rejects.toMatchObject({ code: "network" });
    expect(unansweredPaymentId(pair("user-ana", "group-shown"))).toBeNull();

    expect(announced).not.toHaveBeenCalled();
    endLandedMemberPayments(read);
    expect(announced).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ operationId: "shown", amountCents: 1488 }),
    );
  });

  it.each<[string, () => Promise<unknown> | void]>([
    [
      "it was answered",
      () =>
        sendMemberPayment({ operationId: "group-over:user-ana", ...pair("user-ana", "group-over") }, () =>
          Promise.resolve("ack"),
        ),
    ],
    [
      "its retry heard it was undone",
      () =>
        sendMemberPayment({ operationId: "group-over:user-ana", ...pair("user-ana", "group-over") }, () =>
          Promise.reject(new RequestError("settlement_voided")),
        ).catch(() => undefined),
    ],
    ["the ledger shows it", () => publish("group-over:user-ana")],
    ["the ledger shows it undone", () => publish("group-over:user-ana", { voided: true })],
    [
      "the ledger shows it refused",
      () => publish("group-over:user-ana", { valid: false, reason: "settlement_overpay" }),
    ],
  ])("is a new one once %s", async (_ending, end) => {
    await lose("user-ana", "group-over");
    expect(unansweredPaymentId(pair("user-ana", "group-over"))).toBe("group-over:user-ana");
    await end();
    expect(unansweredPaymentId(pair("user-ana", "group-over"))).toBeNull();
  });
});

it("never announces a payment the server refused", async () => {
  await failWith("refused", new RequestError("amount_exceeds_debt"));
  publish("refused");
  expect(announced).not.toHaveBeenCalled();
});
