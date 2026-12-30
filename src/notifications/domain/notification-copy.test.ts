import { describe, expect, it } from "vitest";
import {
  STRUCTURAL_NOTIFICATION_BODIES,
  categoryFor,
  hasStructuralRef,
  isMoneyEvent,
  recipientsFor,
  settlementCounterparty,
  structuralEventNotification,
  type EventNotificationMember,
  type EventNotificationPayload,
  type GroupEventRow,
} from "./notification-copy";

const ALL_EVENT_KINDS: readonly GroupEventRow["kind"][] = [
  "expense_created",
  "expense_edited",
  "expense_deleted",
  "expense_restored",
  "settlement_recorded",
  "settlement_voided",
  "member_invited",
  "member_joined",
  "member_left",
  "member_removed",
  "guest_claimed",
  "nudge",
  "assignment_room_opened",
];

function event(overrides: Partial<GroupEventRow> = {}): GroupEventRow {
  const row: GroupEventRow = {
    id: 101,
    group_id: "group-1",
    actor_id: "ana",
    kind: "expense_created",
    ledger_expense_id: null,
    ledger_settlement_id: null,
    ledger_seq: null,
    subject_user_id: null,
    payload: {},
    created_at: "2026-09-06T12:00:00Z",
    notified_at: null,
  };
  return { ...row, ...overrides };
}

function member(
  userId: string,
  status: "invited" | "accepted" = "accepted",
  prefs: EventNotificationMember["notificationPreferences"] = {},
  archived = false,
): EventNotificationMember {
  return {
    userId,
    status,
    archived,
    notificationPreferences: prefs,
  };
}

function payloadOf(
  body: string,
  url: string,
  category: EventNotificationPayload["category"],
): EventNotificationPayload {
  return { title: "Dividimos", body, url, tag: "event-101", category };
}

describe("recipientsFor", () => {
  it("sends expense events to accepted members except the actor", () => {
    const members = [member("ana"), member("bruno"), member("carol", "invited")];
    expect(recipientsFor(event(), members)).toEqual(["bruno"]);
  });

  it("sends money events to archived accepted members", () => {
    const members = [member("ana", "accepted", {}, true), member("bruno"), member("carol", "accepted", {}, true)];
    expect(recipientsFor(event(), members)).toEqual(["bruno", "carol"]);
  });

  it("skips archived members for non-money events", () => {
    const members = [member("ana"), member("bruno"), member("carol", "accepted", {}, true)];
    const joined = event({ kind: "member_joined", subject_user_id: null });
    expect(recipientsFor(joined, members)).toEqual(["bruno"]);
  });

  it("routes nudges and settlements to an archived accepted subject", () => {
    const members = [member("ana"), member("carol", "accepted", {}, true)];
    const nudge = event({ kind: "nudge", subject_user_id: "carol" });
    expect(recipientsFor(nudge, members)).toEqual(["carol"]);
    const settled = event({
      kind: "settlement_recorded",
      subject_user_id: "carol",
    });
    expect(recipientsFor(settled, members)).toEqual(["carol"]);
  });

  it("keeps archived members out of invitations", () => {
    const members = [member("ana"), member("carol", "accepted", {}, true)];
    const invited = event({
      kind: "member_invited",
      payload: { userIds: ["carol"] },
    });
    expect(recipientsFor(invited, members)).toEqual([]);
  });

  it("reads invited ids only from an object payload's userIds array", () => {
    const members = [member("ana"), member("carol")];
    const invited = event({ kind: "member_invited", payload: { userIds: ["carol"] } });
    expect(recipientsFor(invited, members)).toEqual(["carol"]);
    for (const payload of [[], "text", { userIds: "carol" }, { userIds: [7] }]) {
      expect(recipientsFor(event({ kind: "member_invited", payload }), members)).toEqual([]);
    }
  });

  it("sends no nudge or settlement to a subject that is not accepted", () => {
    const members = [member("ana"), member("carol", "invited")];
    const nudge = event({ kind: "nudge", subject_user_id: "carol" });
    expect(recipientsFor(nudge, members)).toEqual([]);
    const settled = event({
      kind: "settlement_recorded",
      subject_user_id: "carol",
    });
    expect(recipientsFor(settled, members)).toEqual([]);
  });

  it("keeps every accepted member when the event has no actor", () => {
    const members = [member("bruno"), member("carol")];
    expect(recipientsFor(event({ actor_id: null }), members)).toEqual(["bruno", "carol"]);
  });

  it("sends settlement kinds only to the counterparty", () => {
    const members = [member("ana"), member("bruno"), member("carol")];
    const row = event({
      kind: "settlement_recorded",
      ledger_settlement_id: "st-1",
      subject_user_id: "bruno",
      payload: { amountCents: 3000, fromKind: "user", fromId: "ana", toUserId: "bruno" },
    });
    expect(recipientsFor(row, members)).toEqual(["bruno"]);
  });

  it("sends nudges only to the subject", () => {
    const members = [member("ana"), member("bruno")];
    const row = event({
      kind: "nudge",
      subject_user_id: "bruno",
      payload: { amountCents: 500 },
    });
    expect(recipientsFor(row, members)).toEqual(["bruno"]);
  });

  it("skips settlement subjects that are not group members", () => {
    const row = event({
      kind: "settlement_voided",
      subject_user_id: "zeca",
    });
    expect(recipientsFor(row, [member("ana")])).toEqual([]);
  });

  it("sends member_invited to the invited users only", () => {
    const members = [member("ana"), member("carol", "invited")];
    const row = event({
      kind: "member_invited",
      subject_user_id: "carol",
      payload: { userIds: ["carol", "zeca"] },
    });
    expect(recipientsFor(row, members)).toEqual(["carol"]);
  });

  it("excludes actor and subject from join, leave, removal and claim events", () => {
    const members = [member("ana"), member("bruno"), member("carol")];
    const joined = event({
      kind: "member_joined",
      actor_id: "bruno",
      subject_user_id: "bruno",
    });
    expect(recipientsFor(joined, members)).toEqual(["ana", "carol"]);
    const left = event({
      kind: "member_left",
      actor_id: "bruno",
      subject_user_id: "bruno",
    });
    expect(recipientsFor(left, members)).toEqual(["ana", "carol"]);
    const removed = event({
      kind: "member_removed",
      actor_id: "ana",
      subject_user_id: "bruno",
    });
    expect(recipientsFor(removed, members)).toEqual(["carol"]);
    const claimed = event({
      kind: "guest_claimed",
      actor_id: "bruno",
      subject_user_id: "bruno",
    });
    expect(recipientsFor(claimed, members)).toEqual(["ana", "carol"]);
  });
});

describe("categoryFor", () => {
  it("maps kinds to notification categories", () => {
    expect(categoryFor("expense_created")).toBe("expenses");
    expect(categoryFor("expense_edited")).toBe("expenses");
    expect(categoryFor("expense_deleted")).toBe("expenses");
    expect(categoryFor("expense_restored")).toBe("expenses");
    expect(categoryFor("settlement_recorded")).toBe("settlements");
    expect(categoryFor("settlement_voided")).toBe("settlements");
    expect(categoryFor("nudge")).toBe("nudges");
    expect(categoryFor("member_invited")).toBe("groups");
    expect(categoryFor("member_joined")).toBe("groups");
    expect(categoryFor("member_left")).toBe("groups");
    expect(categoryFor("member_removed")).toBe("groups");
    expect(categoryFor("guest_claimed")).toBe("groups");
    expect(categoryFor("assignment_room_opened")).toBe("expenses");
  });
});

describe("structuralEventNotification", () => {
  it("uses allowlisted invite copy and preserves group and DM deep links", () => {
    const invited = event({
      kind: "member_invited",
      subject_user_id: "carol",
      payload: { userIds: ["carol"] },
    });
    expect(structuralEventNotification(invited, false)).toEqual(
      payloadOf("Você recebeu um convite", "/app/groups/group-1", "groups"),
    );
    expect(structuralEventNotification(invited, true)).toEqual(
      payloadOf("Você recebeu um convite", "/app/conversations/ana", "groups"),
    );
    expect(structuralEventNotification({ ...invited, actor_id: null }, true)).toEqual(
      payloadOf("Você recebeu um convite", "/app/groups/group-1", "groups"),
    );
  });

  it("uses allowlisted room copy and ignores payload titles and totals", () => {
    const room = event({
      kind: "assignment_room_opened",
      payload: { roomId: "room-1", title: "Jantar Secreto", totalCents: 99999 },
    });
    expect(structuralEventNotification(room, false)).toEqual(
      payloadOf("Divisão de itens disponível", "/app/groups/group-1", "expenses"),
    );
    expect(structuralEventNotification(room, true)).toEqual(
      payloadOf("Divisão de itens disponível", "/app/conversations/ana", "expenses"),
    );
  });

  it("uses generic activity copy for nudges and keeps the home link", () => {
    const nudge = event({ kind: "nudge", subject_user_id: "bruno", payload: { amountCents: 500 } });
    expect(structuralEventNotification(nudge, false)).toEqual(
      payloadOf("Nova atividade em um grupo", "/app", "nudges"),
    );
    expect(structuralEventNotification(nudge, true)).toEqual(
      payloadOf("Nova atividade em uma conversa", "/app", "nudges"),
    );
  });

  it("uses generic activity copy and preserves deep links for membership events", () => {
    for (const kind of ["member_joined", "member_left", "member_removed"] as const) {
      const row = event({ kind, actor_id: "ana", subject_user_id: "bruno" });
      expect(structuralEventNotification(row, false)).toEqual(
        payloadOf("Nova atividade em um grupo", "/app/groups/group-1", "groups"),
      );
      expect(structuralEventNotification(row, true)).toEqual(
        payloadOf("Nova atividade em uma conversa", "/app/conversations/ana", "groups"),
      );
    }
  });

  it("uses generic copy and bill or home links for expenses, guest claims and settlements", () => {
    const edited = event({
      kind: "expense_edited",
      ledger_expense_id: "expense-1",
      ledger_seq: 7,
      payload: { totalCents: 5000, title: "Jantar" },
    });
    expect(structuralEventNotification(edited, false)).toEqual(
      payloadOf("Nova atividade em um grupo", "/app/bill/expense-1", "expenses"),
    );
    expect(structuralEventNotification(edited, true)).toEqual(
      payloadOf("Nova atividade em uma conversa", "/app/bill/expense-1", "expenses"),
    );

    const claimed = event({
      kind: "guest_claimed",
      ledger_expense_id: "expense-1",
      ledger_seq: 8,
      payload: { displayName: "Convidada Secreta" },
    });
    expect(structuralEventNotification(claimed, false)).toEqual(
      payloadOf("Nova atividade em um grupo", "/app/bill/expense-1", "groups"),
    );

    const voided = event({
      kind: "settlement_voided",
      ledger_settlement_id: "settlement-1",
      ledger_seq: 9,
      payload: { amountCents: 3000 },
    });
    expect(structuralEventNotification(voided, false)).toEqual(
      payloadOf("Nova atividade em um grupo", "/app", "settlements"),
    );
    expect(structuralEventNotification(voided, true)).toEqual(
      payloadOf("Nova atividade em uma conversa", "/app", "settlements"),
    );
  });

  it("emits only brand title and allowlisted copy with no names, titles or money", () => {
    const allowlist = new Set<string>(Object.values(STRUCTURAL_NOTIFICATION_BODIES));
    for (const kind of ALL_EVENT_KINDS) {
      for (const isDm of [false, true]) {
        const payload = structuralEventNotification(
          event({
            kind,
            ledger_expense_id: kind.startsWith("expense") || kind === "guest_claimed" ? "expense-1" : null,
            ledger_settlement_id: kind.startsWith("settlement") ? "settlement-1" : null,
            payload: { title: "Jantar VIP", displayName: "Pessoa Secreta", amountCents: 12345, totalCents: 67890 },
          }),
          isDm,
        );
        expect(payload.title).toBe("Dividimos");
        expect(allowlist.has(payload.body)).toBe(true);
        expect(payload.tag).toBe("event-101");
        const wire = JSON.stringify(payload);
        for (const forbidden of ["Jantar", "VIP", "Pessoa", "Secreta", "12345", "67890", "R$"]) {
          expect(wire).not.toContain(forbidden);
        }
      }
    }
  });
});

describe("settlementCounterparty", () => {
  it("routes a payment to the actor's counterparty, never to a guest debtor", () => {
    const parties = { from_kind: "user" as const, from_id: "ana", to_user_id: "bruno" };
    expect(settlementCounterparty("ana", parties)).toBe("bruno");
    expect(settlementCounterparty("bruno", parties)).toBe("ana");
    expect(settlementCounterparty("bruno", { ...parties, from_kind: "guest", from_id: "guest-1" })).toBeNull();
    expect(settlementCounterparty(null, parties)).toBeNull();
  });
});

describe("isMoneyEvent", () => {
  it("classifies expense, settlement and guest claim kinds as money", () => {
    expect(isMoneyEvent(event({ kind: "expense_created" }))).toBe(true);
    expect(isMoneyEvent(event({ kind: "expense_edited" }))).toBe(true);
    expect(isMoneyEvent(event({ kind: "settlement_recorded" }))).toBe(true);
    expect(isMoneyEvent(event({ kind: "settlement_voided" }))).toBe(true);
    expect(isMoneyEvent(event({ kind: "guest_claimed" }))).toBe(true);
  });

  it("leaves membership, nudges and room announcements out", () => {
    expect(isMoneyEvent(event({ kind: "member_joined" }))).toBe(false);
    expect(isMoneyEvent(event({ kind: "member_invited" }))).toBe(false);
    expect(isMoneyEvent(event({ kind: "nudge" }))).toBe(false);
    expect(isMoneyEvent(event({ kind: "assignment_room_opened" }))).toBe(false);
  });
});

describe("hasStructuralRef", () => {
  it("requires a ledger expense or settlement id, never a bare ledger position", () => {
    expect(hasStructuralRef(event({ ledger_expense_id: "expense-1" }))).toBe(true);
    expect(hasStructuralRef(event({ kind: "settlement_recorded", ledger_settlement_id: "settlement-1" }))).toBe(true);
    expect(hasStructuralRef(event({ ledger_seq: 7 }))).toBe(false);
    expect(hasStructuralRef(event())).toBe(false);
  });
});
