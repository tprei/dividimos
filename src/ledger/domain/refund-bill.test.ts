import { describe, expect, it } from "vitest";
import { buildFactPayloads } from "./build-facts";
import { decodeSettlementBillV1, encodeSettlementBillV1 } from "./fact-codec";
import { isRefundBill, refundBillId, refundBillOf } from "./refund-bill";

const GIVER = "00000000-0000-0000-0000-000000000001";
const JOAO = "10000000-0000-0000-0000-000000000001";
const LU = "10000000-0000-0000-0000-000000000002";
const RANDOM_ID = "3f2b8c1a-9d4e-4f7a-b1c2-5e6d7f8a9b0c";
const REFUND_ID = "3f2b8c1a-9d4e-8f7a-b1c2-5e6d7f8a9b0c";

describe("refund bill ids", () => {
  it("puts the mark where a random id has its 4, and tells the two apart", () => {
    expect(refundBillId(RANDOM_ID)).toBe(REFUND_ID);
    expect(isRefundBill(REFUND_ID)).toBe(true);
    expect(isRefundBill(RANDOM_ID)).toBe(false);
  });

  it("can be the bill a payment is linked to", () => {
    const json = encodeSettlementBillV1({ v: 1, expenseId: REFUND_ID });

    expect(decodeSettlementBillV1(json)).toEqual({ ok: true, value: { v: 1, expenseId: REFUND_ID } });
  });
});

describe("refundBillOf", () => {
  it("records what the giver paid as the guest's share, and nothing of their own", () => {
    const { header, payload } = refundBillOf(
      GIVER,
      [{ guestId: JOAO, displayName: "João", cents: 3000 }],
      "2027-01-01",
    );

    const built = buildFactPayloads({
      header,
      payload,
      assignmentRoomId: null,
      mintGuestId: () => {
        throw new Error("every guest already has an id");
      },
    });

    expect(built).toEqual({
      ok: true,
      value: {
        money: {
          v: 1,
          expenseType: "single_amount",
          totalCents: 3000,
          participants: [
            { kind: "user", userId: GIVER },
            { kind: "guest", guestId: JOAO, displayName: "João" },
          ],
          shares: [0, 3000],
          payers: [{ participantIndex: 0, amountCents: 3000 }],
          assignmentRoomId: null,
        },
        content: {
          v: 1,
          title: "Devolução pra João",
          merchantName: null,
          occurredOn: "2027-01-01",
          serviceFeeBasisPoints: 0,
          fixedFeeCents: 0,
          items: [],
          itemAssignments: null,
          splitMethod: "fixed",
        },
      },
    });
  });

  it("counts the guests in the title when there is more than one", () => {
    const { header, payload } = refundBillOf(
      GIVER,
      [
        { guestId: JOAO, displayName: "João", cents: 3000 },
        { guestId: LU, displayName: "Lu", cents: 1250 },
      ],
      "2027-01-01",
    );

    expect(header.title).toBe("Devolução pra 2 convidados");
    expect(header.totalCents).toBe(4250);
    expect(payload.shares).toEqual([0, 3000, 1250]);
  });
});
