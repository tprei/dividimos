import { describe, expect, it } from "vitest";
import type { GroupEvent } from "@/conversations/domain/message";
import type { BillMoney } from "@/ledger/domain/event-money";
import { billLine, describeEvent, type EventCopyContext, eventLine, paymentNames } from "./event-copy";

function makeEvent(overrides: Partial<GroupEvent>): GroupEvent {
  return {
    id: 1,
    groupId: "group-1",
    actorId: "u1",
    kind: "expense_created",
    expenseId: null,
    settlementId: null,
    subjectUserId: null,
    payload: {},
    createdAt: "2026-09-06T12:00:00Z",
    actor: { id: "u1", handle: "alice", name: "Alice Souza", avatarUrl: null, isBot: false },
    expenseTitle: null,
    ...overrides,
  };
}

function makeBill(overrides: Partial<BillMoney> = {}): BillMoney {
  return {
    totalCents: 5430,
    previousTotalCents: null,
    myShareCents: 0,
    myPaidCents: 0,
    payerIds: ["u1"],
    change: null,
    ...overrides,
  };
}

const names: Record<string, string> = {
  u1: "Alice",
  u2: "Bruno",
  u3: "Carol",
  u4: "Davi",
  u5: "Elis",
  "guest-1": "Tio Beto",
};

const ctx: EventCopyContext = { viewerId: "viewer", nameOf: (id) => names[id] ?? null, isDm: false };

const paid = { amountCents: 3000, fromKind: "user", fromId: "u1", toUserId: "u2" };

describe("describeEvent", () => {
  it("names a new bill with its total", () => {
    const event = makeEvent({ expenseTitle: "Almoço", bill: makeBill() });
    expect(describeEvent(event, ctx)).toBe("Alice adicionou Almoço (R$\u00A054,30)");
  });

  it("leaves the total out until this device can read it", () => {
    expect(describeEvent(makeEvent({ expenseTitle: "Almoço" }), ctx)).toBe("Alice adicionou Almoço");
    expect(describeEvent(makeEvent({}), ctx)).toBe("Alice adicionou uma conta");
  });

  it("says what an edit changed", () => {
    const edited = (bill?: BillMoney) =>
      describeEvent(makeEvent({ kind: "expense_edited", expenseTitle: "Jantar", bill }), ctx);
    expect(edited(makeBill({ change: "total", previousTotalCents: 5000, totalCents: 7500 }))).toBe(
      "Alice mudou Jantar de R$\u00A050,00 para R$\u00A075,00",
    );
    expect(edited(makeBill({ change: "people" }))).toBe("Alice mudou quem participa de Jantar");
    expect(edited(makeBill({ change: "payers" }))).toBe("Alice mudou quem pagou Jantar");
    expect(edited(makeBill({ change: "shares" }))).toBe("Alice mudou a divisão de Jantar");
    expect(edited(makeBill({ change: "details" }))).toBe("Alice editou Jantar");
    expect(edited()).toBe("Alice editou Jantar");
  });

  it("describes a deleted and a restored bill", () => {
    expect(describeEvent(makeEvent({ kind: "expense_deleted", expenseTitle: "Almoço" }), ctx)).toBe(
      "Alice apagou Almoço",
    );
    expect(describeEvent(makeEvent({ kind: "expense_restored", expenseTitle: "Almoço" }), ctx)).toBe(
      "Alice restaurou Almoço",
    );
  });

  it("names both sides of a payment, whoever recorded it", () => {
    const event = makeEvent({ kind: "settlement_recorded", payload: paid });
    expect(describeEvent(event, ctx)).toBe("Alice pagou R$\u00A030,00 pra Bruno");
    expect(describeEvent(event, { ...ctx, viewerId: "u2" })).toBe("Alice pagou R$\u00A030,00 pra você");
    expect(describeEvent({ ...event, actorId: "u2" }, { ...ctx, viewerId: "u1" })).toBe(
      "Você pagou R$\u00A030,00 pra Bruno",
    );
  });

  it("names a guest payer and never calls one você", () => {
    const event = makeEvent({
      kind: "settlement_recorded",
      payload: { ...paid, fromKind: "guest", fromId: "guest-1" },
    });
    expect(describeEvent(event, ctx)).toBe("Tio Beto pagou R$\u00A030,00 pra Bruno");
    expect(describeEvent(event, { ...ctx, viewerId: "guest-1" })).toBe("Tio Beto pagou R$\u00A030,00 pra Bruno");
  });

  it("says who undid a payment, with the amount once it is readable", () => {
    expect(describeEvent(makeEvent({ kind: "settlement_voided", payload: paid }), ctx)).toBe(
      "Alice desfez um pagamento de R$\u00A030,00",
    );
    expect(describeEvent(makeEvent({ kind: "settlement_voided" }), ctx)).toBe("Alice desfez um pagamento");
    expect(describeEvent(makeEvent({ kind: "settlement_recorded" }), ctx)).toBe("Alice registrou um pagamento");
  });

  it("falls back to the actor's own first name, then to Alguém", () => {
    const stranger = { ...ctx, nameOf: () => null };
    expect(describeEvent(makeEvent({ expenseTitle: "Almoço" }), stranger)).toBe("Alice adicionou Almoço");
    expect(describeEvent(makeEvent({ expenseTitle: "Almoço", actorId: null, actor: null }), stranger)).toBe(
      "Alguém adicionou Almoço",
    );
    expect(describeEvent(makeEvent({ kind: "settlement_recorded", payload: { ...paid, toUserId: "gone" } }), ctx)).toBe(
      "Alice pagou R$\u00A030,00 pra alguém",
    );
  });

  it("invites people into an open room by the event's title, never the payload's", () => {
    const event = makeEvent({ kind: "assignment_room_opened", payload: { title: "Segredo" } });
    expect(describeEvent(event, ctx)).toBe("Alice abriu uma conta. Marca o que é seu!");
  });
});

describe("eventLine", () => {
  const joined = (id: number, userId: string) =>
    makeEvent({ id, kind: "member_joined", actorId: userId, subjectUserId: userId });

  it("folds arrivals into one line, in the order people came", () => {
    expect(eventLine([joined(1, "u2")], ctx)).toEqual({ lead: "Bruno", rest: "entrou no grupo" });
    expect(eventLine([joined(2, "u3"), joined(1, "u2")], ctx)).toEqual({
      lead: "Bruno e Carol",
      rest: "entraram no grupo",
    });
    expect(eventLine([joined(1, "u2"), joined(2, "u3"), joined(3, "u4"), joined(4, "u5")], ctx)).toEqual({
      lead: "Bruno, Carol e mais 2",
      rest: "entraram no grupo",
    });
  });

  it("puts the viewer first", () => {
    expect(eventLine([joined(1, "u2"), joined(2, "viewer")], ctx)).toEqual({
      lead: "Você e Bruno",
      rest: "entraram no grupo",
    });
  });

  it("says conversa between two people", () => {
    const dm = { ...ctx, isDm: true };
    expect(eventLine([joined(1, "u2")], dm)).toEqual({ lead: "Bruno", rest: "entrou na conversa" });
    expect(eventLine([makeEvent({ kind: "member_left", subjectUserId: "u2" })], dm)).toEqual({
      lead: "Bruno",
      rest: "saiu da conversa",
    });
  });

  it("describes invitations, removals, claims and reminders", () => {
    expect(eventLine([makeEvent({ kind: "member_invited", payload: { userIds: ["u2", "u3"] } })], ctx)).toEqual({
      lead: "Alice",
      rest: "convidou Bruno e Carol",
    });
    expect(eventLine([makeEvent({ kind: "member_removed", subjectUserId: "u2" })], ctx)).toEqual({
      lead: "Alice",
      rest: "removeu Bruno",
    });
    expect(
      eventLine([makeEvent({ kind: "guest_claimed", subjectUserId: "u2", payload: { displayName: "Bruninho" } })], ctx),
    ).toEqual({ lead: "Bruno", rest: "entrou como Bruninho" });
    expect(eventLine([makeEvent({ kind: "nudge", subjectUserId: "viewer" })], ctx)).toEqual({
      lead: "Alice",
      rest: "lembrou você de acertar as contas",
    });
  });
});

describe("billLine", () => {
  it("says who paid", () => {
    expect(billLine(makeEvent({ bill: makeBill() }), ctx)).toBe("Alice pagou");
    expect(billLine(makeEvent({ bill: makeBill({ payerIds: ["u2", "viewer"] }) }), ctx)).toBe("Você e Bruno pagaram");
    expect(billLine(makeEvent({ bill: makeBill({ payerIds: [] }) }), ctx)).toBe("Alice adicionou");
    expect(billLine(makeEvent({}), ctx)).toBe("Alice adicionou");
  });

  it("says who changed, deleted or restored it", () => {
    expect(billLine(makeEvent({ kind: "expense_edited", bill: makeBill({ change: "total" }) }), ctx)).toBe(
      "Alice mudou o valor",
    );
    expect(billLine(makeEvent({ kind: "expense_deleted" }), ctx)).toBe("Alice apagou");
    expect(billLine(makeEvent({ kind: "expense_restored" }), ctx)).toBe("Alice restaurou");
  });
});

describe("paymentNames", () => {
  it("is null until the payment is readable", () => {
    expect(paymentNames(makeEvent({ kind: "settlement_recorded" }), ctx)).toBeNull();
    expect(
      paymentNames(makeEvent({ kind: "settlement_recorded", payload: { ...paid, amountCents: "3000" } }), ctx),
    ).toBeNull();
    expect(paymentNames(makeEvent({ kind: "settlement_recorded", payload: paid }), { ...ctx, viewerId: "u2" })).toEqual(
      { payer: "Alice", receiver: "você" },
    );
  });
});
