import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SettlementFoldEntry } from "@/ledger/domain/fold";
import { startNewSession } from "@/shared/backend/session";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { ledgerWithPayment } from "@/test/landed-ledger";
import { me } from "@/test/store-fixtures";
import { endLandedMemberPayments, onMemberPaymentLanded, sendMemberPayment } from "./landed-payments";

const GROUP = "group-1";
const announced = vi.fn();
let stopAnnouncing: () => void;

function publish(operationId: string, entry: Partial<SettlementFoldEntry> = {}) {
  endLandedMemberPayments(ledgerWithPayment(GROUP, {
    operationId, authorId: me.id, toUserId: "user-bob", amountCents: 1488, ...entry,
  }));
}

function failWith(operationId: string, error: Error) {
  return expect(sendMemberPayment(operationId, () => Promise.reject(error))).rejects.toBe(error);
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
      operationId: "lost", groupId: GROUP, fromId: "user-1", toUserId: "user-bob", amountCents: 1488,
    });
    expect(useAppStore.getState().copiedPix).toMatchObject([copy]);
  });

  it("is still announced after a retry with another amount was refused", async () => {
    await loseAnswer("changed");
    await failWith("changed", new RequestError("invalid_argument"));

    publish("changed");
    expect(announced).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ operationId: "changed", amountCents: 1488 }));
  });

  it("is left to its own answer while it is sent again", async () => {
    await loseAnswer("resent");
    const answer = Promise.withResolvers<string>();
    const sending = sendMemberPayment("resent", () => answer.promise);
    publish("resent");
    answer.resolve("ack");

    await expect(sending).resolves.toBe("ack");
    publish("resent");
    expect(announced).not.toHaveBeenCalled();
  });

  it("is not announced by an older send failing while a newer one of the same payment runs", async () => {
    const older = Promise.withResolvers<string>();
    const newer = Promise.withResolvers<string>();
    const first = sendMemberPayment("twice", () => older.promise);
    const second = sendMemberPayment("twice", () => newer.promise);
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
    const sending = sendMemberPayment("cut-off", () => answer.promise);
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
    const first = sendMemberPayment("sent-again", () => older.promise);
    startNewSession();
    const second = sendMemberPayment("sent-again", () => newer.promise);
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

it("never announces a payment the server refused", async () => {
  await failWith("refused", new RequestError("amount_exceeds_debt"));
  publish("refused");
  expect(announced).not.toHaveBeenCalled();
});
