import "server-only";
import { createAdminClient } from "@/shared/backend/supabase-admin";
import { openServerSecret, ServerSecretError } from "@/shared/backend/server-secrets";
import { fromPgBytea } from "@/shared/kernel/bytes";
import type { PushDevice } from "./push-devices";
import { sendPushNotification, type PushPayload, type WebPushPreview } from "./send-web-push";
import { sendFcmNotification, isFcmConfigured } from "./send-fcm";

type SubscriptionChannel = "web" | "fcm";

/** What one dispatch achieved. `failed` devices are worth retrying later. */
export interface DispatchOutcome {
  sent: number;
  cleaned: number;
  failed: number;
}

type DeviceOutcome = "sent" | "stale" | "failed";

/**
 * Send a push notification to all of a user's registered devices, which the
 * caller reads together with those of everyone else it notifies.
 * Routes to Web Push or FCM based on the subscription's channel.
 *
 * Every device settles independently: one rejecting provider can neither
 * abort its siblings nor skip stale-row cleanup, and the returned counts
 * always describe what actually happened.
 */
export async function notifyUser(
  userId: string,
  payload: PushPayload,
  devices: readonly PushDevice[],
  preview?: Omit<WebPushPreview, "recipientUserId">,
): Promise<DispatchOutcome> {
  const settled = await Promise.allSettled(
    devices.map(async (row): Promise<DeviceOutcome> => {
      const channel = (row.channel ?? "web") as SubscriptionChannel;

      let decrypted: string;
      try {
        decrypted = openServerSecret(
          {
            kind: "push-subscription",
            userId,
            channel,
            endpointDigest: fromPgBytea(row.endpoint_digest),
          },
          row.subscription_encrypted,
        );
      } catch (thrown) {
        if (thrown instanceof ServerSecretError && thrown.code === "server_secret_invalid") {
          return "stale";
        }
        return "failed";
      }

      if (channel === "fcm") {
        // No provider credentials is a dispatch failure, not a silent success.
        if (!isFcmConfigured()) return "failed";
        return (await sendFcmNotification(decrypted, payload)) ? "sent" : "stale";
      }

      const outcome = await sendPushNotification(
        decrypted,
        payload,
        preview === undefined ? undefined : { ...preview, recipientUserId: userId },
      );
      if (outcome.status === "accepted") return "sent";
      return outcome.status === "stale" ? "stale" : "failed";
    }),
  );

  let sent = 0;
  let failed = 0;
  const staleIds: string[] = [];

  settled.forEach((result, index) => {
    if (result.status === "rejected") {
      failed++;
      return;
    }
    if (result.value === "sent") sent++;
    else if (result.value === "failed") failed++;
    else staleIds.push(devices[index].id);
  });

  let cleaned = 0;
  if (staleIds.length > 0) {
    const { error: deleteError } = await createAdminClient()
      .from("push_subscriptions")
      .delete()
      .in("id", staleIds);
    if (deleteError === null) cleaned = staleIds.length;
  }

  return { sent, cleaned, failed };
}
