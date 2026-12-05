import { BRAND } from "@/lib/brand";
import type { NotificationCategory, NotificationPreferences } from "@/types";
import type { Database } from "@/types/database";
import { formatBRL } from "@/lib/currency";
import { describeEvent } from "@/lib/ledger/event-copy";

export type GroupEventRow = Database["public"]["Tables"]["group_events"]["Row"];

export type SettlementPartiesRow = Pick<
  Database["public"]["Tables"]["ledger_settlements"]["Row"],
  "from_kind" | "from_id" | "to_user_id"
>;

export interface EventNotificationMember {
  userId: string;
  name: string;
  status: "invited" | "accepted";
  archived: boolean;
  notificationPreferences: NotificationPreferences;
}

export interface EventNotificationPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
  category: NotificationCategory;
}

export const STRUCTURAL_NOTIFICATION_BODIES = {
  invite: "Você recebeu um convite",
  roomOpened: "Divisão de itens disponível",
  dmActivity: "Nova atividade em uma conversa",
  groupActivity: "Nova atividade em um grupo",
} as const;

export type StructuralNotificationBody =
  (typeof STRUCTURAL_NOTIFICATION_BODIES)[keyof typeof STRUCTURAL_NOTIFICATION_BODIES];

function payloadRecord(event: GroupEventRow): Record<string, unknown> {
  const payload = event.payload;
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    return {};
  }
  return payload;
}

export function categoryFor(kind: GroupEventRow["kind"]): NotificationCategory {
  if (kind.startsWith("expense")) return "expenses";
  if (kind.startsWith("settlement")) return "settlements";
  if (kind === "nudge") return "nudges";
  if (kind === "assignment_room_opened") return "expenses";
  return "groups";
}

export function isMoneyEvent(event: GroupEventRow): boolean {
  return (
    event.kind.startsWith("expense") ||
    event.kind.startsWith("settlement") ||
    event.kind === "guest_claimed"
  );
}

export function hasStructuralRef(event: GroupEventRow): boolean {
  return (
    typeof event.ledger_expense_id === "string" ||
    typeof event.ledger_settlement_id === "string"
  );
}

export function settlementCounterparty(actorId: string | null, parties: SettlementPartiesRow): string | null {
  if (actorId === null) return null;
  if (actorId !== parties.to_user_id) return parties.to_user_id;
  return parties.from_kind === "user" ? parties.from_id : null;
}

export function recipientsFor(
  event: GroupEventRow,
  members: EventNotificationMember[],
): string[] {
  const kind = event.kind;
  const byId = new Map(members.map((member) => [member.userId, member]));

  if (kind.startsWith("settlement") || kind === "nudge") {
    const subject = event.subject_user_id;
    const subjectMember = subject ? byId.get(subject) : undefined;
    return subjectMember && !subjectMember.archived ? [subjectMember.userId] : [];
  }

  if (kind === "member_invited") {
    const raw = payloadRecord(event).userIds;
    const invited = new Set(
      Array.isArray(raw)
        ? raw.filter((id): id is string => typeof id === "string")
        : [],
    );
    return members
      .filter((member) => invited.has(member.userId) && !member.archived)
      .map((member) => member.userId);
  }

  const excluded = new Set<string>();
  if (event.actor_id) excluded.add(event.actor_id);
  if (
    kind === "member_joined" ||
    kind === "member_left" ||
    kind === "member_removed" ||
    kind === "guest_claimed"
  ) {
    if (event.subject_user_id) excluded.add(event.subject_user_id);
  }

  return members
    .filter(
      (member) =>
        member.status === "accepted" &&
        !member.archived &&
        !excluded.has(member.userId),
    )
    .map((member) => member.userId);
}

function eventUrl(event: GroupEventRow, isDm: boolean): string {
  const kind = event.kind;
  if (kind.startsWith("expense") && event.expense_id) {
    return `/app/bill/${event.expense_id}`;
  }
  if (kind.startsWith("settlement") || kind === "nudge") {
    return "/app";
  }
  if (isDm && event.actor_id) {
    return `/app/conversations/${event.actor_id}`;
  }
  return `/app/groups/${event.group_id}`;
}

function structuralEventBody(
  kind: GroupEventRow["kind"],
  isDm: boolean,
): StructuralNotificationBody {
  switch (kind) {
    case "member_invited":
      return STRUCTURAL_NOTIFICATION_BODIES.invite;
    case "assignment_room_opened":
      return STRUCTURAL_NOTIFICATION_BODIES.roomOpened;
    case "expense_created":
    case "expense_edited":
    case "expense_deleted":
    case "expense_restored":
    case "settlement_recorded":
    case "settlement_voided":
    case "member_joined":
    case "member_left":
    case "member_removed":
    case "guest_claimed":
    case "nudge":
      return isDm
        ? STRUCTURAL_NOTIFICATION_BODIES.dmActivity
        : STRUCTURAL_NOTIFICATION_BODIES.groupActivity;
  }
}

export function structuralEventNotification(
  event: GroupEventRow,
  isDm: boolean,
): EventNotificationPayload {
  return {
    title: BRAND.name,
    body: structuralEventBody(event.kind, isDm),
    url: eventUrl(event, isDm),
    tag: `event-${event.id}`,
    category: categoryFor(event.kind),
  };
}

export interface EventNotificationContext {
  groupName: string;
  isDm: boolean;
  actorName: string;
  viewerId: string;
  nameOf: (userId: string) => string;
  expenseTitle: string | null;
  recipientShareCents: number | null;
}

export function eventNotification(
  event: GroupEventRow,
  ctx: EventNotificationContext,
): EventNotificationPayload {
  const body =
    ctx.isDm && event.kind === "member_invited"
      ? "quer conversar com você"
      : describeEvent(
          {
            id: event.id,
            groupId: event.group_id,
            actorId: event.actor_id,
            kind: event.kind,
            expenseId: event.expense_id,
            settlementId: event.settlement_id,
            subjectUserId: event.subject_user_id,
            payload: payloadRecord(event),
            createdAt: event.created_at,
            actor: null,
            expenseTitle: null,
          },
          {
            actorName: ctx.actorName,
            nameOf: ctx.nameOf,
            expenseTitle: ctx.expenseTitle,
            viewerId: ctx.viewerId,
          },
        );

  const shareSuffix =
    event.kind === "expense_created" && ctx.recipientShareCents !== null
      ? ` · sua parte: ${formatBRL(ctx.recipientShareCents)}`
      : "";

  return {
    title: ctx.isDm ? ctx.actorName : ctx.groupName,
    body: `${body}${shareSuffix}`,
    url: eventUrl(event, ctx.isDm),
    tag: `event-${event.id}`,
    category: categoryFor(event.kind),
  };
}
