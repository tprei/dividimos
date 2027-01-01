import { describe, expect, it } from "vitest";
import { storeEventOf } from "@/conversations/application/open-events";
import { paymentNames } from "@/conversations/domain/event-copy";
import { paymentOf } from "@/conversations/domain/event-payload";
import type { LedgerEvent } from "@/conversations/domain/message";
import type { DecryptedFact, MoneyV1 } from "@/ledger/domain/facts";
import { foldGroupLedger } from "@/ledger/domain/fold";
import { settlementsOf } from "@/ledger/domain/ledger-views";
import { isSettlementParty } from "@/settlements/domain/settlement-policy";
import { moneyV1, expenseFact, settlementFact } from "@/test/fact-fixtures";
import { ledgerEvent } from "@/test/conversation-fixtures";

const GROUP = "20000000-0000-0000-0000-000000000001";
const ANA = "00000000-0000-0000-0000-000000000001";
const JOAO = "00000000-0000-0000-0000-000000000002";
const ZE = "10000000-0000-0000-0000-000000000001";
const DINNER = "30000000-0000-0000-0000-000000000001";
const PAYMENT = "40000000-0000-0000-0000-000000000001";
const CAIO = "00000000-0000-0000-0000-000000000003";
const TAXI = "30000000-0000-0000-0000-000000000002";
const AT = "2026-11-02T10:00:00Z";

const money: MoneyV1 = moneyV1({
  totalCents: 2000,
  participants: [
    { kind: "user", userId: ANA },
    { kind: "guest", guestId: ZE, displayName: "Zé" },
  ],
  shares: [1000, 1000],
  payers: [{ participantIndex: 0, amountCents: 2000 }],
});

const taxi: MoneyV1 = moneyV1({
  totalCents: 2000,
  participants: [
    { kind: "user", userId: ANA },
    { kind: "user", userId: CAIO },
  ],
  shares: [1000, 1000],
  payers: [{ participantIndex: 1, amountCents: 2000 }],
});

const facts: DecryptedFact[] = [
  { kind: "membership", seq: 1, groupId: GROUP, userId: ANA, change: "accepted", createdAt: AT },
  { kind: "membership", seq: 2, groupId: GROUP, userId: JOAO, change: "accepted", createdAt: AT },
  expenseFact({
    seq: 3,
    groupId: GROUP,
    expenseId: DINNER,
    authorId: ANA,
    participantUserIds: [ANA],
    guestIds: [ZE],
    money,
    createdAt: AT,
  }),
  settlementFact({
    seq: 4,
    groupId: GROUP,
    settlementId: PAYMENT,
    fromKind: "guest",
    fromId: ZE,
    toUserId: ANA,
    authorId: ANA,
    amountCents: 1000,
    createdAt: AT,
  }),
  { kind: "guest_claim", seq: 5, groupId: GROUP, guestId: ZE, userId: JOAO, createdAt: AT },
];

describe("a payment whose receiver later claimed the guest who paid", () => {
  const state = foldGroupLedger(GROUP, [
    ...facts.slice(0, 3),
    { kind: "membership", seq: 4, groupId: GROUP, userId: CAIO, change: "accepted", createdAt: AT },
    expenseFact({
      seq: 5,
      groupId: GROUP,
      expenseId: TAXI,
      authorId: CAIO,
      participantUserIds: [ANA, CAIO],
      guestIds: [],
      money: taxi,
      createdAt: AT,
    }),
    settlementFact({
      seq: 6,
      groupId: GROUP,
      settlementId: PAYMENT,
      fromKind: "guest",
      fromId: ZE,
      toUserId: CAIO,
      authorId: CAIO,
      amountCents: 1000,
      createdAt: AT,
    }),
    { kind: "guest_claim", seq: 7, groupId: GROUP, guestId: ZE, userId: CAIO, createdAt: AT },
  ]);

  it("still shows the guest as the one who paid", () => {
    expect(settlementsOf(state)).toMatchObject([{ fromKind: "guest", fromId: ZE, toUserId: CAIO }]);
  });
});

describe("a payment made by a guest who was claimed later", () => {
  const state = foldGroupLedger(GROUP, facts);
  const recorded: LedgerEvent = ledgerEvent({
    id: 1,
    groupId: GROUP,
    actorId: ANA,
    kind: "settlement_recorded",
    settlementId: PAYMENT,
    createdAt: AT,
    ledgerPosition: { seq: 4, versionNo: null },
  });

  it("reads as the claimer's own, with the undo the ledger allows", () => {
    const event = storeEventOf({
      event: recorded,
      context: { viewerId: JOAO, state, contents: new Map(), outcomes: new Map() },
    });
    if (event === null) throw new Error("the payment event was dropped");
    const payment = paymentOf(event);
    if (payment === null) throw new Error("the payment was unreadable");

    expect(paymentNames(event, { viewerId: JOAO, nameOf: () => null, isDm: false })).toEqual({
      payer: "Você",
      receiver: "alguém",
    });
    expect(isSettlementParty(JOAO, payment.payer, payment.toUserId)).toBe(true);
    expect(settlementsOf(state)[0]).toMatchObject({ fromKind: "user", fromId: JOAO });
  });
});
