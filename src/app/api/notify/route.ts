import { NextResponse } from "next/server";
import { z } from "zod/mini";
import { createClient } from "@/shared/backend/supabase-server";
import { createAdminClient } from "@/shared/backend/supabase-admin";
import { getSupabaseStorageNamespace } from "@/shared/backend/storage-namespace";
import { parseSealedPushPreview } from "@/notifications/infrastructure/sealed-preview";
import { JsonObject, WireInt } from "@/shared/kernel/wire";
import { notifyUser } from "@/notifications/server/notify-user";
import { enforceRateLimit } from "@/shared/backend/rate-limit";
import { AppError } from "@/shared/backend/api-error";
import {
  categoryFor,
  hasStructuralRef,
  isMoneyEvent,
  recipientsFor,
  settlementCounterparty,
  structuralEventNotification,
  type EventNotificationMember,
} from "@/notifications/domain/notification-copy";
import type { NotificationCategory, NotificationPreferences } from "@/people/domain/notification-preferences";
import type { Json } from "@/shared/backend/database";

const NOTIFICATION_CATEGORIES: NotificationCategory[] = [
  "expenses",
  "settlements",
  "nudges",
  "groups",
  "messages",
];

const NotifyBodySchema = z.object({ eventId: WireInt, sealed: z.optional(z.unknown()) });

function readPreferences(json: Json | null): NotificationPreferences {
  const parsed = JsonObject.safeParse(json);
  if (!parsed.success) {
    return {};
  }
  const prefs: NotificationPreferences = {};
  for (const category of NOTIFICATION_CATEGORIES) {
    const value = parsed.data[category];
    if (typeof value === "boolean") {
      prefs[category] = value;
    }
  }
  return prefs;
}

/** Lets a later attempt re-dispatch an event that never reached anyone. */
async function releaseClaim(
  admin: ReturnType<typeof createAdminClient>,
  eventId: number,
): Promise<void> {
  await admin
    .from("group_events")
    .update({ notified_at: null })
    .eq("id", eventId);
}

export async function POST(request: Request): Promise<Response> {
  const supabase = await createClient();
  const { data: claims, error: claimsError } = await supabase.auth.getClaims();
  if (claimsError || !claims) {
    return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  }
  const callerId = claims.claims.sub;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }
  const parsedBody = NotifyBodySchema.safeParse(body);
  if (!parsedBody.success) {
    return NextResponse.json({ error: "eventId inválido" }, { status: 400 });
  }
  const { eventId } = parsedBody.data;

  const admin = createAdminClient();
  const { data: event, error: claimError } = await admin
    .from("group_events")
    .update({ notified_at: new Date().toISOString() })
    .eq("id", eventId)
    .is("notified_at", null)
    .eq("actor_id", callerId)
    .select()
    .maybeSingle();
  if (claimError) {
    console.error("notify route failed", claimError);
    return NextResponse.json(
      { sent: 0, cleaned: 0, failed: 1, recipients: 0, skipped: 0 },
      { status: 500 },
    );
  }

  if (!event) {
    return new NextResponse(null, { status: 204 });
  }

  // One dispatch, one token: an actor cannot fan out unboundedly by
  // generating events. Failing closed here means zero sends.
  try {
    await enforceRateLimit("push.send", callerId);
  } catch (error) {
    await releaseClaim(admin, eventId);
    if (error instanceof AppError && error.code === "RATE_LIMIT_EXCEEDED") {
      return NextResponse.json(
        { error: "Muitas notificações. Tente novamente em alguns segundos." },
        { status: 429 },
      );
    }
    return NextResponse.json(
      { error: "Não foi possível verificar o limite de notificações." },
      { status: 503 },
    );
  }

  try {
    if (isMoneyEvent(event) && !hasStructuralRef(event)) {
      return NextResponse.json({ sent: 0, cleaned: 0, failed: 0, recipients: 0, skipped: 0 });
    }
    const partiesRead =
      typeof event.ledger_settlement_id === "string" && event.subject_user_id === null
        ? admin
            .from("ledger_settlements")
            .select("from_kind, from_id, to_user_id")
            .eq("id", event.ledger_settlement_id)
            .maybeSingle()
        : null;
    const [groupResult, membersResult, blockersResult, partiesResult] = await Promise.all([
      admin
        .from("groups")
        .select("id, kind, current_epoch")
        .eq("id", event.group_id)
        .maybeSingle(),
      admin
        .from("group_members")
        .select("user_id, status, archived_at, users!group_members_user_id_fkey ( notification_preferences )")
        .eq("group_id", event.group_id),
      admin.rpc("get_push_blockers", { p_actor_id: callerId }),
      partiesRead,
    ]);
    if (groupResult.error) throw groupResult.error;
    if (blockersResult.error) throw blockersResult.error;
    if (partiesResult?.error) throw partiesResult.error;
    const group = groupResult.data;
    if (!group) {
      // Deleted after this event was claimed. Its events cascade with it, so
      // there is nobody left to notify and nothing to retry.
      return NextResponse.json({ error: "Grupo não encontrado" }, { status: 404 });
    }
    const memberRows = membersResult.data;
    const pushBlockers = new Set(blockersResult.data);

    const members: EventNotificationMember[] = (memberRows ?? []).map((row) => ({
      userId: row.user_id,
      status: row.status,
      archived: row.archived_at !== null,
      notificationPreferences: readPreferences(
        row.users?.notification_preferences ?? null,
      ),
    }));

    const category = categoryFor(event.kind);
    const memberById = new Map(members.map((member) => [member.userId, member]));
    const parties = partiesResult?.data ?? null;
    const routed = parties === null ? event : { ...event, subject_user_id: settlementCounterparty(event.actor_id, parties) };
    const targets = [...new Set(recipientsFor(routed, members))].flatMap(
      (userId) => {
        const member = memberById.get(userId);
        if (
          !member ||
          pushBlockers.has(userId) ||
          member.notificationPreferences[category] === false
        ) {
          return [];
        }
        return [member];
      },
    );

    let skipped = 0;
    const payload = structuralEventNotification(event, group.kind === "dm");
    const sealed = parseSealedPushPreview(parsedBody.data.sealed);
    const previewBinds =
      sealed !== null &&
      group.kind !== "dm" &&
      event.kind !== "member_invited" &&
      sealed.eventId === event.id &&
      sealed.groupId === event.group_id &&
      sealed.kind === event.kind &&
      sealed.epoch === group.current_epoch &&
      payload.tag === `event-${event.id}`;
    const preview = previewBinds
      ? { namespace: getSupabaseStorageNamespace(), sealed }
      : undefined;

    const results = await Promise.all(
      targets.map(async (member) => {
        // Per (actor, recipient): one exhausted pair skips that recipient
        // only, and never blocks a sibling or another actor.
        try {
          await enforceRateLimit("push.send-pair", `${callerId}:${member.userId}`);
        } catch {
          skipped++;
          return { sent: 0, cleaned: 0, failed: 0 };
        }

        return notifyUser(
          member.userId,
          {
            title: payload.title,
            body: payload.body,
            url: payload.url,
            tag: payload.tag,
          },
          preview,
        );
      }),
    );

    const outcome = results.reduce(
      (total, result) => ({
        sent: total.sent + result.sent,
        cleaned: total.cleaned + result.cleaned,
        failed: total.failed + result.failed,
      }),
      { sent: 0, cleaned: 0, failed: 0 },
    );

    // Hold a claim only when there is a transport failure worth retrying.
    // Preference suppression, missing devices, and stale-device cleanup are
    // terminal outcomes for this event.
    if (outcome.sent === 0 && (outcome.failed > 0 || skipped > 0)) {
      await releaseClaim(admin, eventId);
    }

    return NextResponse.json({
      ...outcome,
      skipped,
      recipients: targets.length,
    });
  } catch (error) {
    console.error("notify route failed", error);
    await releaseClaim(admin, eventId);
    return NextResponse.json(
      { sent: 0, cleaned: 0, failed: 1, recipients: 0, skipped: 0 },
      { status: 500 },
    );
  }
}
