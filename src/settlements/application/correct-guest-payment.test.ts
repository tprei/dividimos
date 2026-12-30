import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GuestRefund } from "@/settlements/domain/guest-refund";
import { RequestError } from "@/shared/kernel/request-error";
import { createGuestCorrections } from "./correct-guest-payment";

const mocks = vi.hoisted(() => ({ voidSettlement: vi.fn(), receiveFromGuest: vi.fn() }));

vi.mock("@/settlements/application/save-payment", () => ({ voidSettlement: mocks.voidSettlement }));
vi.mock("@/settlements/application/receive-from-guest", () => ({ receiveFromGuest: mocks.receiveFromGuest }));
vi.mock("@/ledger/application/write-intent", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  newVoidIntent: ({ settlementId }: { settlementId: string }) => ({ kind: "void_settlement", settlementId }),
}));

function refund(guestId: string, paymentIds: string[], keptCents: number): GuestRefund {
  return { guestId, owesCents: keptCents, paidCents: 5000, refundCents: 5000 - keptCents, receiverIds: ["marina"], correction: { paymentIds, keptCents } };
}

const start = (refunds: GuestRefund[]) => ({ groupId: "g1", receiverId: "marina", refunds });
const written = () => [
  ...mocks.voidSettlement.mock.calls.map(([{ settlementId }], index) => [mocks.voidSettlement.mock.invocationCallOrder[index], `undo ${settlementId}`]),
  ...mocks.receiveFromGuest.mock.calls.map(([{ guestId, amountCents }], index) => [mocks.receiveFromGuest.mock.invocationCallOrder[index], `${guestId} paid ${amountCents}`]),
].sort(([a], [b]) => Number(a) - Number(b)).map(([, what]) => what);

beforeEach(() => {
  vi.resetAllMocks();
});

describe("correcting what guests paid", () => {
  it("undoes each guest's payments before recording what stays of them", async () => {
    await createGuestCorrections().run(start([refund("joao", ["p1", "p2"], 3000), refund("lu", ["p3"], 0)]));

    expect(written()).toEqual(["undo p1", "undo p2", "joao paid 3000", "undo p3"]);
    expect(mocks.receiveFromGuest).toHaveBeenCalledExactlyOnceWith({
      groupId: "g1", guestId: "joao", creditorId: "marina", amountCents: 3000, allowOverpay: true,
    });
  });

  it("goes on from the payment that was not recorded, without undoing anything twice", async () => {
    mocks.receiveFromGuest.mockRejectedValueOnce(new RequestError("network"));
    const corrections = createGuestCorrections();
    const both = start([refund("joao", ["p1"], 3000), refund("lu", ["p2"], 1000)]);

    await expect(corrections.run(both)).rejects.toMatchObject({ code: "network" });
    expect(corrections.missingCents()).toBe(3000);

    await corrections.run(both);
    expect(written()).toEqual(["undo p1", "joao paid 3000", "joao paid 3000", "undo p2", "lu paid 1000"]);
    expect(corrections.missingCents()).toBe(0);
  });

  it("still records what is missing when the group no longer shows anything to return", async () => {
    mocks.receiveFromGuest.mockRejectedValueOnce(new RequestError("network"));
    const corrections = createGuestCorrections();
    await expect(corrections.run(start([refund("joao", ["p1"], 3000)]))).rejects.toThrow();

    await corrections.run(start([]));
    expect(written()).toEqual(["undo p1", "joao paid 3000", "joao paid 3000"]);
  });

  it("has nothing missing when it stopped before the last payment was undone", async () => {
    mocks.voidSettlement.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new RequestError("network"));
    const corrections = createGuestCorrections();
    await expect(corrections.run(start([refund("joao", ["p1", "p2"], 3000)]))).rejects.toThrow();
    expect(corrections.missingCents()).toBe(0);
    expect(mocks.receiveFromGuest).not.toHaveBeenCalled();
  });
});
