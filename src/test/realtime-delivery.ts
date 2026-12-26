import type { RealtimeChannel } from "@supabase/supabase-js";
import { vi } from "vitest";
import { withPg } from "@/test/integration-helpers";

const PROBE_EVENT = "delivery_probe";

export async function waitForDelivery(channel: RealtimeChannel): Promise<void> {
  let delivered = false;
  channel.on("broadcast", { event: PROBE_EVENT }, () => {
    delivered = true;
  });
  await withPg((db) =>
    vi.waitFor(
      async () => {
        if (delivered) return;
        await db.query("select realtime.send('{}'::jsonb, $1, $2, true)", [PROBE_EVENT, channel.subTopic]);
        throw new Error(`${channel.topic} joined, but Realtime is not reading database broadcasts yet`);
      },
      { timeout: 30_000, interval: 100 },
    ),
  );
}
