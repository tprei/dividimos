import { NextResponse } from "next/server";
import * as z from "zod/mini";
import type { GroupEventRow } from "@/notifications/domain/notification-copy";
import { claimEvent, notifyEvent, releaseEvent } from "@/notifications/server/notify-event";
import { AppError } from "@/shared/backend/api-error";
import { refusal, signedInRoute } from "@/shared/backend/api-route";
import { enforceRateLimit } from "@/shared/backend/rate-limit";
import { createAdminClient } from "@/shared/backend/supabase-admin";
import { WireInt } from "@/shared/kernel/wire";

const BodySchema = z.object({ eventId: WireInt, sealed: z.optional(z.unknown()) });

function failed(error: unknown): Response {
  console.error("notify route failed", error);
  return NextResponse.json({ sent: 0, cleaned: 0, failed: 1, recipients: 0, skipped: 0 }, { status: 500 });
}

export const POST = signedInRoute(async (request, actorId) => {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return refusal("JSON inválido", 400);
  }
  const body = BodySchema.safeParse(raw);
  if (!body.success) return refusal("eventId inválido", 400);
  const { eventId, sealed } = body.data;

  const admin = createAdminClient();
  let event: GroupEventRow | null;
  try {
    event = await claimEvent(admin, eventId, actorId);
  } catch (error) {
    return failed(error);
  }
  if (!event) return new NextResponse(null, { status: 204 });

  // One token per event: nobody can fan out without bound by generating
  // events. When the limiter fails, nothing is sent.
  try {
    await enforceRateLimit("push.send", actorId);
  } catch (error) {
    await releaseEvent(admin, eventId);
    return error instanceof AppError && error.code === "RATE_LIMIT_EXCEEDED"
      ? refusal("Muitas notificações. Tente novamente em alguns segundos.", 429)
      : refusal("Não foi possível verificar o limite de notificações.", 503);
  }

  try {
    const outcome = await notifyEvent(admin, event, actorId, sealed);
    if (outcome === null) return refusal("Grupo não encontrado", 404);
    // Muted categories, missing devices and stale devices are final. Only a
    // transport failure is worth another attempt.
    if (outcome.sent === 0 && (outcome.failed > 0 || outcome.skipped > 0)) {
      await releaseEvent(admin, eventId);
    }
    return NextResponse.json(outcome);
  } catch (error) {
    const response = failed(error);
    await releaseEvent(admin, eventId);
    return response;
  }
});
