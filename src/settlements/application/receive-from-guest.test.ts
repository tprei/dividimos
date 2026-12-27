import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recordSettlement, type SettlementMutationAck } from "@/settlements/application/save-payment";
import { startNewSession } from "@/shared/backend/session";
import { RequestError, type RequestErrorCode } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { ledgerWithPayment } from "@/test/landed-ledger";
import { me } from "@/test/store-fixtures";
import { endLandedReceipts, onReceiptLanded, receiveFromGuest } from "./receive-from-guest";

vi.mock("@/settlements/application/save-payment", () => ({ recordSettlement: vi.fn() }));

const GROUP = "group-1";
const ACK: SettlementMutationAck = { groupId: GROUP, ledgerVersion: 2, eventId: 1, settlementId: "settlement-1" };
const announced = vi.fn();
let stopAnnouncing: () => void;

type SentReceipt = {
  answer: PromiseWithResolvers<SettlementMutationAck>;
  result: Promise<SettlementMutationAck>;
};

// Receipts are held at module scope, so each test uses its own guest.
function receive(guestId: string): SentReceipt {
  const answer = Promise.withResolvers<SettlementMutationAck>();
  vi.mocked(recordSettlement).mockReturnValueOnce(answer.promise);
  const result = receiveFromGuest({
    groupId: GROUP, guestId, creditorId: me.id, amountCents: 3115, allowOverpay: false,
  });
  result.catch(() => undefined);
  return { answer, result };
}

async function refuse({ answer, result }: SentReceipt, code: RequestErrorCode) {
  answer.reject(new RequestError(code));
  await expect(result).rejects.toMatchObject({ code });
}

const cutOff = (receipt: SentReceipt) => refuse(receipt, "unauthenticated");

function sentIds(): string[] {
  return vi.mocked(recordSettlement).mock.calls.map(([input]) => input.operationId);
}

function publish(operationId: string) {
  endLandedReceipts(ledgerWithPayment(GROUP, {
    operationId, authorId: me.id, toUserId: me.id, amountCents: 3115, fromKind: "guest", fromId: "guest",
  }));
}

beforeEach(() => {
  vi.mocked(recordSettlement).mockReset();
  announced.mockReset();
  useAppStore.getState().reset();
  useAppStore.setState({ me });
  stopAnnouncing = onReceiptLanded(announced);
});

afterEach(() => stopAnnouncing());

describe("a guest receipt still being sent when the session ends", () => {
  it("is sent again as the same receipt after its first answer was cut off", async () => {
    const first = receive("guest-cut-off");
    startNewSession();
    await cutOff(first);

    receive("guest-cut-off");
    expect(sentIds()).toHaveLength(2);
    expect(sentIds()[1]).toBe(sentIds()[0]);
  });

  it("does not wait for the first answer to be sent again, nor end when that answer is cut off", async () => {
    const first = receive("guest-still-out");
    startNewSession();
    const redo = receive("guest-still-out");
    expect(sentIds()).toHaveLength(2);
    expect(sentIds()[1]).toBe(sentIds()[0]);

    await cutOff(first);
    const joined = receive("guest-still-out");
    expect(sentIds()).toHaveLength(2);

    redo.answer.resolve(ACK);
    await expect(joined.result).resolves.toBe(ACK);
  });

  it("is announced once when its owner's ledger shows it, before its own answer arrives", async () => {
    const first = receive("guest-landed");
    const [operationId] = sentIds();
    startNewSession();
    useAppStore.setState({ me: { ...me, id: "user-2" } });
    publish(operationId);
    expect(announced).not.toHaveBeenCalled();

    startNewSession();
    useAppStore.setState({ me });
    publish(operationId);
    expect(announced).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      groupId: GROUP, guestId: "guest-landed", amountCents: 3115,
    }));

    const next = receive("guest-landed");
    await cutOff(first);
    expect(sentIds()[1]).not.toBe(operationId);
    receive("guest-landed");
    expect(sentIds()).toHaveLength(2);
    next.answer.resolve(ACK);
    await next.result;
  });
});

describe("a guest receipt tried again after its answer was lost", () => {
  it.each(["unauthenticated", "session_revoked", "keys_rate_limited"] as const)(
    "is still the same receipt after a retry refused with %s, and is announced when the ledger shows it",
    async (code) => {
      const guestId = `guest-retry-${code}`;
      await refuse(receive(guestId), "network");
      await refuse(receive(guestId), code);
      await refuse(receive(guestId), "network");
      const [operationId] = sentIds();
      expect(sentIds()).toEqual([operationId, operationId, operationId]);

      publish(operationId);
      expect(announced).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ guestId, amountCents: 3115 }));
    },
  );

  it("ends when the retry finds that the debt no longer holds it", async () => {
    await refuse(receive("guest-smaller-debt"), "network");
    await refuse(receive("guest-smaller-debt"), "amount_exceeds_debt");
    receive("guest-smaller-debt");
    expect(sentIds()).toHaveLength(3);
    expect(sentIds()[1]).toBe(sentIds()[0]);
    expect(sentIds()[2]).not.toBe(sentIds()[0]);
  });
});

it("starts a new receipt after the server refuses the session itself", async () => {
  await cutOff(receive("guest-refused"));
  receive("guest-refused");
  expect(sentIds()).toHaveLength(2);
  expect(sentIds()[1]).not.toBe(sentIds()[0]);
});
