import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recordSettlement, type SettlementMutationAck } from "@/settlements/application/save-payment";
import { startNewSession } from "@/shared/backend/session";
import { RequestError, type RequestErrorCode } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { ledgerWithGuestDebt, ledgerWithPayment } from "@/test/landed-ledger";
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
function receive(guestId: string, { amountCents = 3115, allowOverpay = false } = {}): SentReceipt {
  const answer = Promise.withResolvers<SettlementMutationAck>();
  vi.mocked(recordSettlement).mockReturnValueOnce(answer.promise);
  const result = receiveFromGuest({
    groupId: GROUP, guestId, creditorId: me.id, amountCents, allowOverpay,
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
  it.each(["unauthenticated", "session_revoked", "keys_rate_limited", "invalid_argument", "group_locked"] as const)(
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

  it.each(["amount_exceeds_debt", "guest_not_receivable"] as const)(
    "lets another amount take its place after a retry refused with %s, under the same id",
    async (code) => {
      const guestId = `guest-refused-${code}`;
      await refuse(receive(guestId), "network");
      await refuse(receive(guestId), code);
      const [operationId] = sentIds();
      // A new bill makes the debt cover the first receipt again, and its request may still be on its way.
      endLandedReceipts(ledgerWithGuestDebt(GROUP, guestId, me.id, 9000));

      const other = receive(guestId, { amountCents: 9000 });
      expect(sentIds()).toEqual([operationId, operationId, operationId]);
      expect(vi.mocked(recordSettlement).mock.calls[2][0]).toMatchObject({ amountCents: 9000 });
      other.answer.resolve(ACK);
      await other.result;

      receive(guestId, { amountCents: 9000 });
      expect(sentIds()[3]).not.toBe(operationId);
    },
  );

  it("is announced with the amount the ledger holds when the first request lands after another amount took its place", async () => {
    await refuse(receive("guest-first-lands"), "network");
    await refuse(receive("guest-first-lands"), "amount_exceeds_debt");
    await refuse(receive("guest-first-lands", { amountCents: 9000 }), "network");
    publish(sentIds()[0]);

    expect(announced).toHaveBeenCalledExactlyOnceWith(
      { groupId: GROUP, guestId: "guest-first-lands", creditorId: me.id, amountCents: 3115 },
    );
  });

  it("is over once the guest was claimed, because the server never stores one for them again", async () => {
    await refuse(receive("guest-claimed-since"), "network");
    await refuse(receive("guest-claimed-since"), "guest_claimed");
    receive("guest-claimed-since");
    expect(sentIds()[2]).not.toBe(sentIds()[0]);
  });
});

describe("another amount from a guest whose last receipt got no answer", () => {
  it("takes its place, under the same id, once the guest owes less than the first one", async () => {
    await refuse(receive("guest-owes-less"), "network");
    endLandedReceipts(ledgerWithGuestDebt(GROUP, "guest-owes-less", me.id, 2790));

    receive("guest-owes-less", { amountCents: 2790 });
    expect(sentIds()).toHaveLength(2);
    expect(sentIds()[1]).toBe(sentIds()[0]);
    expect(vi.mocked(recordSettlement).mock.calls[1][0]).toMatchObject({ amountCents: 2790 });
    expect(announced).not.toHaveBeenCalled();
  });

  it("waits for the first one while the guest still owes enough for it", async () => {
    const guestId = "guest-owes-enough";
    await refuse(receive(guestId), "network");
    endLandedReceipts(ledgerWithGuestDebt(GROUP, guestId, me.id, 2790));
    endLandedReceipts(ledgerWithGuestDebt(GROUP, guestId, me.id, 3115));
    endLandedReceipts(ledgerWithGuestDebt("group-2", guestId, me.id, 0));

    await expect(receive(guestId, { amountCents: 2790 }).result).rejects.toMatchObject({ code: "guest_receipt_unresolved" });
    expect(sentIds()).toHaveLength(1);
  });

  it("waits for a first one that passed what I am owed, but not once the guest owes less than it", async () => {
    await refuse(receive("guest-paid-more", { allowOverpay: true }), "network");
    endLandedReceipts(ledgerWithGuestDebt(GROUP, "guest-paid-more", "user-2", 3115));
    await expect(receive("guest-paid-more", { amountCents: 2790 }).result)
      .rejects.toMatchObject({ code: "guest_receipt_unresolved" });
    expect(sentIds()).toHaveLength(1);

    endLandedReceipts(ledgerWithGuestDebt(GROUP, "guest-paid-more", "user-2", 2790));
    receive("guest-paid-more", { amountCents: 2790 });
    expect(sentIds()).toHaveLength(2);
  });

  it("waits for a first one that landed late while nobody could be told", async () => {
    await refuse(receive("guest-landed-late"), "network");
    endLandedReceipts(ledgerWithGuestDebt(GROUP, "guest-landed-late", me.id, 2790));
    stopAnnouncing();
    publish(sentIds()[0]);

    await expect(receive("guest-landed-late", { amountCents: 2790 }).result)
      .rejects.toMatchObject({ code: "guest_receipt_unresolved" });
    expect(sentIds()).toHaveLength(1);
  });

  it.each([["undone", { voided: true }], ["refused", { valid: false }]])(
    "is a new receipt once the ledger shows the first one %s",
    async (label, entry) => {
      const guestId = `guest-first-${label}`;
      await refuse(receive(guestId), "network");
      const [operationId] = sentIds();
      const { groupId, state, previousHealth } = ledgerWithPayment(GROUP, {
        operationId, authorId: me.id, toUserId: me.id, amountCents: 3115, fromKind: "guest", fromId: guestId, ...entry,
      });
      const { rawNets } = ledgerWithGuestDebt(GROUP, guestId, me.id, 3115).state;
      endLandedReceipts({ groupId, state: { ...state, rawNets }, previousHealth });

      receive(guestId, { amountCents: 2790 });
      expect(sentIds()).toHaveLength(2);
      expect(sentIds()[1]).not.toBe(operationId);
    },
  );
});

it("sends the same receipt when its amount is typed again as more than the suggested limit", async () => {
  await refuse(receive("guest-typed-as-more"), "network");
  receive("guest-typed-as-more", { allowOverpay: true });
  const [first, second] = vi.mocked(recordSettlement).mock.calls.map(([input]) => input);
  expect(second).toEqual(first);
});

it("starts a new receipt after the server refuses the session itself", async () => {
  await cutOff(receive("guest-refused"));
  receive("guest-refused");
  expect(sentIds()).toHaveLength(2);
  expect(sentIds()[1]).not.toBe(sentIds()[0]);
});
