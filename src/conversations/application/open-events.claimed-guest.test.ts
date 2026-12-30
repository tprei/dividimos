import { describe, expect, it } from "vitest";
import { storeEventOf } from "@/conversations/application/open-events";
import { paymentNames } from "@/conversations/domain/event-copy";
import { paymentOf } from "@/conversations/domain/event-payload";
import type { LedgerEvent } from "@/conversations/domain/message";
import { encodeMoneyV1 } from "@/ledger/domain/fact-codec";
import type { DecryptedFact, MoneyV1 } from "@/ledger/domain/facts";
import { foldGroupLedger } from "@/ledger/domain/fold";
import { settlementsOf } from "@/ledger/domain/ledger-views";
import { isSettlementParty } from "@/settlements/domain/settlement-policy";

const GROUP = "20000000-0000-0000-0000-000000000001";
const ANA = "00000000-0000-0000-0000-000000000001";
const JOAO = "00000000-0000-0000-0000-000000000002";
const ZE = "10000000-0000-0000-0000-000000000001";
const DINNER = "30000000-0000-0000-0000-000000000001";
const PAYMENT = "40000000-0000-0000-0000-000000000001";
const CAIO = "00000000-0000-0000-0000-000000000003";
const TAXI = "30000000-0000-0000-0000-000000000002";
const AT = "2026-11-02T10:00:00Z";

const money: MoneyV1 = {
  v: 1,
  expenseType: "single_amount",
  totalCents: 2000,
  participants: [
    { kind: "user", userId: ANA },
    { kind: "guest", guestId: ZE, displayName: "Zé" },
  ],
  shares: [1000, 1000],
  payers: [{ participantIndex: 0, amountCents: 2000 }],
  assignmentRoomId: null,
};

const taxi: MoneyV1 = {
  v: 1,
  expenseType: "single_amount",
  totalCents: 2000,
  participants: [
    { kind: "user", userId: ANA },
    { kind: "user", userId: CAIO },
  ],
  shares: [1000, 1000],
  payers: [{ participantIndex: 1, amountCents: 2000 }],
  assignmentRoomId: null,
};

const facts: DecryptedFact[] = [
  { kind: "membership", seq: 1, groupId: GROUP, userId: ANA, change: "accepted", createdAt: AT },
  { kind: "membership", seq: 2, groupId: GROUP, userId: JOAO, change: "accepted", createdAt: AT },
  {
    kind: "expense_version",
    seq: 3,
    groupId: GROUP,
    expenseId: DINNER,
    versionNo: 1,
    authorId: ANA,
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: 1,
    lifecycle: "active",
    participantUserIds: [ANA],
    guestIds: [ZE],
    money,
    moneyJson: encodeMoneyV1(money),
    signatureValid: true,
    createdAt: AT,
  },
  {
    kind: "settlement",
    seq: 4,
    groupId: GROUP,
    settlementId: PAYMENT,
    operationId: PAYMENT,
    fromKind: "guest",
    fromId: ZE,
    toUserId: ANA,
    authorId: ANA,
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: 1,
    allowOverpay: false,
    money: { v: 1, amountCents: 1000, allowOverpay: false },
    signatureValid: true,
    createdAt: AT,
  },
  { kind: "guest_claim", seq: 5, groupId: GROUP, guestId: ZE, userId: JOAO, createdAt: AT },
];

describe("a payment whose receiver later claimed the guest who paid", () => {
  const state = foldGroupLedger(GROUP, [
    ...facts.slice(0, 3),
    { kind: "membership", seq: 4, groupId: GROUP, userId: CAIO, change: "accepted", createdAt: AT },
    {
      kind: "expense_version",
      seq: 5,
      groupId: GROUP,
      expenseId: TAXI,
      versionNo: 1,
      authorId: CAIO,
      authorGeneration: 1,
      epoch: 1,
      schemaVersion: 1,
      lifecycle: "active",
      participantUserIds: [ANA, CAIO],
      guestIds: [],
      money: taxi,
      moneyJson: encodeMoneyV1(taxi),
      signatureValid: true,
      createdAt: AT,
    },
    {
      kind: "settlement",
      seq: 6,
      groupId: GROUP,
      settlementId: PAYMENT,
      operationId: PAYMENT,
      fromKind: "guest",
      fromId: ZE,
      toUserId: CAIO,
      authorId: CAIO,
      authorGeneration: 1,
      epoch: 1,
      schemaVersion: 1,
      allowOverpay: false,
      money: { v: 1, amountCents: 1000, allowOverpay: false },
      signatureValid: true,
      createdAt: AT,
    },
    { kind: "guest_claim", seq: 7, groupId: GROUP, guestId: ZE, userId: CAIO, createdAt: AT },
  ]);

  it("still shows the guest as the one who paid", () => {
    expect(settlementsOf(state)).toMatchObject([{ fromKind: "guest", fromId: ZE, toUserId: CAIO }]);
  });
});

describe("a payment made by a guest who was claimed later", () => {
  const state = foldGroupLedger(GROUP, facts);
  const recorded: LedgerEvent = {
    id: 1,
    groupId: GROUP,
    actorId: ANA,
    kind: "settlement_recorded",
    expenseId: null,
    settlementId: PAYMENT,
    subjectUserId: null,
    payload: {},
    createdAt: AT,
    actor: null,
    ledgerPosition: { seq: 4, versionNo: null },
  };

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
