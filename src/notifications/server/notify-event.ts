import "server-only";
import {
  categoryFor,
  hasStructuralRef,
  isMoneyEvent,
  recipientsFor,
  settlementCounterparty,
  structuralEventNotification,
  type EventNotificationMember,
  type GroupEventRow,
} from "@/notifications/domain/notification-copy";
import { parseSealedPushPreview } from "@/notifications/infrastructure/sealed-preview";
import { notifyUser, type DispatchOutcome } from "@/notifications/server/notify-user";
import { readPushDevices } from "@/notifications/server/push-devices";
import type { NotificationCategory, NotificationPreferences } from "@/people/domain/notification-preferences";
import type { Json } from "@/shared/backend/database";
import { enforceRateLimit } from "@/shared/backend/rate-limit";
import { getSupabaseStorageNamespace } from "@/shared/backend/storage-namespace";
import type { createAdminClient } from "@/shared/backend/supabase-admin";
import { JsonObject } from "@/shared/kernel/wire";

type Admin = ReturnType<typeof createAdminClient>;
type EventGroup = { kind: string; current_epoch: number };
type Audience = { group: EventGroup; targets: EventNotificationMember[] };

export type EventOutcome = DispatchOutcome & { recipients: number; skipped: number };

const NOTHING_SENT: EventOutcome = { sent: 0, cleaned: 0, failed: 0, recipients: 0, skipped: 0 };

const NOTIFICATION_CATEGORIES: NotificationCategory[] = [
  "expenses",
  "settlements",
  "nudges",
  "groups",
  "messages",
];

function readPreferences(json: Json | null): NotificationPreferences {
  const parsed = JsonObject.safeParse(json);
  if (!parsed.success) return {};
  const preferences: NotificationPreferences = {};
  for (const category of NOTIFICATION_CATEGORIES) {
    const value = parsed.data[category];
    if (typeof value === "boolean") preferences[category] = value;
  }
  return preferences;
}

/** Marks the event as notified, once, and only for the person who caused it. */
export async function claimEvent(admin: Admin, eventId: number, actorId: string): Promise<GroupEventRow | null> {
  const { data, error } = await admin
    .from("group_events")
    .update({ notified_at: new Date().toISOString() })
    .eq("id", eventId)
    .is("notified_at", null)
    .eq("actor_id", actorId)
    .select()
    .maybeSingle();
  if (error) throw error;
  return data;
}

/** Lets a later attempt notify an event that never reached anyone. */
export async function releaseEvent(admin: Admin, eventId: number): Promise<void> {
  await admin.from("group_events").update({ notified_at: null }).eq("id", eventId);
}

/** Null when the group was deleted after the event was claimed, so there is nobody left to notify. */
export async function notifyEvent(
  admin: Admin,
  event: GroupEventRow,
  actorId: string,
  sealedPreview: unknown,
): Promise<EventOutcome | null> {
  if (isMoneyEvent(event) && !hasStructuralRef(event)) return NOTHING_SENT;
  const audience = await loadAudience(admin, event, actorId);
  if (audience === null) return null;

  const { title, body, url, tag } = structuralEventNotification(event, audience.group.kind === "dm");
  const preview = previewFor(event, audience.group, tag, sealedPreview);
  const userIds = audience.targets.map(({ userId }) => userId);
  const [devices, allowed] = await Promise.all([
    readPushDevices(admin, userIds),
    Promise.all(userIds.map((userId) => isWithinPairLimit(actorId, userId))),
  ]);
  const outcomes = await Promise.all(
    userIds.map((userId, index) => {
      if (!allowed[index]) return null;
      if (devices === null) return { sent: 0, cleaned: 0, failed: 1 };
      return notifyUser(userId, { title, body, url, tag }, devices.get(userId) ?? [], preview);
    }),
  );

  const total: EventOutcome = { ...NOTHING_SENT, recipients: audience.targets.length };
  for (const outcome of outcomes) {
    if (outcome === null) {
      total.skipped += 1;
      continue;
    }
    total.sent += outcome.sent;
    total.cleaned += outcome.cleaned;
    total.failed += outcome.failed;
  }
  return total;
}

/** One exhausted pair skips that recipient only, and never blocks a sibling or another actor. */
async function isWithinPairLimit(actorId: string, userId: string): Promise<boolean> {
  try {
    await enforceRateLimit("push.send-pair", `${actorId}:${userId}`);
    return true;
  } catch {
    return false;
  }
}

async function loadAudience(admin: Admin, event: GroupEventRow, actorId: string): Promise<Audience | null> {
  const partiesRead =
    typeof event.ledger_settlement_id === "string" && event.subject_user_id === null
      ? admin
          .from("ledger_settlements")
          .select("from_kind, from_id, to_user_id")
          .eq("id", event.ledger_settlement_id)
          .maybeSingle()
      : null;
  const [group, members, blockers, parties] = await Promise.all([
    admin.from("groups").select("id, kind, current_epoch").eq("id", event.group_id).maybeSingle(),
    admin
      .from("group_members")
      .select("user_id, status, archived_at, users!group_members_user_id_fkey ( notification_preferences )")
      .eq("group_id", event.group_id),
    admin.rpc("get_push_blockers", { p_actor_id: actorId }),
    partiesRead,
  ]);
  if (group.error) throw group.error;
  if (blockers.error) throw blockers.error;
  if (parties?.error) throw parties.error;
  if (!group.data) return null;

  const routed = parties?.data
    ? { ...event, subject_user_id: settlementCounterparty(event.actor_id, parties.data) }
    : event;
  const candidates = (members.data ?? []).map((row) => ({
    userId: row.user_id,
    status: row.status,
    archived: row.archived_at !== null,
    notificationPreferences: readPreferences(row.users?.notification_preferences ?? null),
  }));
  return { group: group.data, targets: reachable(routed, candidates, new Set(blockers.data)) };
}

function reachable(
  event: GroupEventRow,
  members: EventNotificationMember[],
  blockers: ReadonlySet<string>,
): EventNotificationMember[] {
  const category = categoryFor(event.kind);
  const memberById = new Map(members.map((member) => [member.userId, member]));
  return [...new Set(recipientsFor(event, members))].flatMap((userId) => {
    const member = memberById.get(userId);
    if (!member || blockers.has(userId) || member.notificationPreferences[category] === false) return [];
    return [member];
  });
}

/** The group name, sealed by the sender's device. Dropped unless it was sealed for exactly this event. */
function previewFor(event: GroupEventRow, group: EventGroup, tag: string, raw: unknown) {
  const sealed = parseSealedPushPreview(raw);
  const belongsToEvent =
    sealed !== null &&
    group.kind !== "dm" &&
    event.kind !== "member_invited" &&
    sealed.eventId === event.id &&
    sealed.groupId === event.group_id &&
    sealed.kind === event.kind &&
    sealed.epoch === group.current_epoch &&
    tag === `event-${event.id}`;
  return belongsToEvent ? { namespace: getSupabaseStorageNamespace(), sealed } : undefined;
}
