import "server-only";
import type { Database } from "@/shared/backend/database";
import type { createAdminClient } from "@/shared/backend/supabase-admin";

type Admin = ReturnType<typeof createAdminClient>;

export type PushDevice = Pick<
  Database["public"]["Tables"]["push_subscriptions"]["Row"],
  "id" | "subscription_encrypted" | "channel" | "endpoint_digest"
>;

const DEVICES_PER_PERSON = 10;
/** The database answers at most 1,000 rows, so one read never asks for more people than fit. */
const PEOPLE_PER_READ = 100;

/**
 * The devices of everyone an event notifies, the most recently used first. Null when a read fails, so each person
 * counts as a failed delivery, which is worth another attempt.
 */
export async function readPushDevices(
  admin: Admin,
  userIds: readonly string[],
): Promise<Map<string, PushDevice[]> | null> {
  const reads = [];
  for (let start = 0; start < userIds.length; start += PEOPLE_PER_READ) {
    reads.push(
      admin
        .from("push_subscriptions")
        .select("id, user_id, subscription_encrypted, channel, endpoint_digest")
        .in("user_id", userIds.slice(start, start + PEOPLE_PER_READ))
        .order("updated_at", { ascending: false }),
    );
  }
  const devices = new Map<string, PushDevice[]>();
  for (const { data, error } of await Promise.all(reads)) {
    if (error !== null) return null;
    for (const { user_id: userId, ...device } of data ?? []) {
      const own = devices.get(userId) ?? [];
      if (own.length < DEVICES_PER_PERSON) devices.set(userId, [...own, device]);
    }
  }
  return devices;
}
