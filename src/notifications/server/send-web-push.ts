import "server-only";
import webpush from "web-push";
import * as z from "zod/mini";
import { PUSH_PREVIEW_ENVELOPE_MAX_CHARS, type SealedPushPreview } from "@/notifications/infrastructure/sealed-preview";
import {
  createRebindingSafeAgent,
  validateWebSubscription,
} from "./check-endpoint";

const PUSH_SEND_TIMEOUT_MS = 10_000;

const VAPID_PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY;
const VAPID_SUBJECT = process.env.VAPID_SUBJECT ?? "mailto:contato@dividimos.ai";

let configured = false;

function ensureConfigured() {
  if (configured) return;
  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
    throw new Error(
      "VAPID keys not configured. Set NEXT_PUBLIC_VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY env vars.",
    );
  }
  webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
  configured = true;
}

export interface PushPayload {
  title: string;
  body: string;
  url?: string;
  icon?: string;
  tag?: string;
}

export interface WebPushPreview {
  namespace: string;
  recipientUserId: string;
  sealed: SealedPushPreview;
}

export type PushSendOutcome =
  | { status: "accepted" }
  | { status: "stale" }
  | { status: "failed" };

const ErrorStatusSchema = z.object({ statusCode: z.custom<number>((raw) => typeof raw === "number") });

function statusCodeOf(error: unknown): number | undefined {
  const parsed = ErrorStatusSchema.safeParse(error);
  return parsed.success ? parsed.data.statusCode : undefined;
}

function withSendDeadline<T>(promise: Promise<T>): Promise<T> {
  const deferred = Promise.withResolvers<never>();
  const timer = setTimeout(
    () => deferred.reject(new Error("push send timed out")),
    PUSH_SEND_TIMEOUT_MS,
  );
  return Promise.race([promise, deferred.promise]).finally(() => clearTimeout(timer));
}

function webPushBody(payload: PushPayload, preview: WebPushPreview | undefined): string {
  if (preview === undefined) return JSON.stringify(payload);
  // Same measure and cap as the service worker, which discards longer envelopes.
  if (JSON.stringify(preview.sealed).length > PUSH_PREVIEW_ENVELOPE_MAX_CHARS) {
    return JSON.stringify(payload);
  }
  return JSON.stringify({ ...payload, preview });
}

/**
 * Send a push notification to a single subscription.
 *
 * The result is deliberately settled. Provider acceptance is not physical
 * delivery, and transient failures must not delete a subscription.
 */
export async function sendPushNotification(
  subscriptionJson: string,
  payload: PushPayload,
  preview?: WebPushPreview,
): Promise<PushSendOutcome> {
  try {
    ensureConfigured();

    const parsed: unknown = JSON.parse(subscriptionJson);
    const validation = await validateWebSubscription(parsed);
    if (!validation.ok) return { status: "failed" };

    const endpoint = new URL(validation.value.endpoint);
    const sendPromise = webpush.sendNotification(
      validation.value,
      webPushBody(payload, preview),
      {
        agent: createRebindingSafeAgent(endpoint.hostname),
        timeout: PUSH_SEND_TIMEOUT_MS,
      },
    );

    await withSendDeadline(sendPromise);
    return { status: "accepted" };
  } catch (error) {
    const statusCode = statusCodeOf(error);
    if (statusCode === 404 || statusCode === 410) {
      return { status: "stale" };
    }
    return { status: "failed" };
  }
}

/**
 * Check whether VAPID keys are configured (useful for graceful degradation).
 */
export function isWebPushConfigured(): boolean {
  return Boolean(VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY);
}
