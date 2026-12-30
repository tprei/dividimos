import { describe, expect, it, vi } from "vitest";
import { createMockSupabase } from "@/test/mock-supabase";
import { readPushDevices } from "./push-devices";

vi.mock("server-only", () => ({}));

function row(userId: string, id: string) {
  return { id, user_id: userId, subscription_encrypted: "sealed", channel: "web", endpoint_digest: "\\xab" };
}

describe("readPushDevices", () => {
  it("keeps the ten most recent devices of each person", async () => {
    const admin = createMockSupabase();
    const phones = Array.from({ length: 11 }, (_, index) => `phone-${index}`);
    admin.onTable("push_subscriptions", { data: [row("bia", "tablet"), ...phones.map((id) => row("ana", id))] });

    const devices = await readPushDevices(admin.client, ["ana", "bia", "caio"]);

    expect(devices?.get("ana")?.map(({ id }) => id)).toEqual(phones.slice(0, 10));
    expect(devices?.get("bia")?.map(({ id }) => id)).toEqual(["tablet"]);
    expect(devices?.has("caio")).toBe(false);
  });

  it("splits a crowd so no read can reach the database's row limit", async () => {
    const admin = createMockSupabase();
    const crowd = Array.from({ length: 150 }, (_, index) => `person-${index}`);
    admin.onTable("push_subscriptions", { data: [row("person-3", "a")] });
    admin.onTable("push_subscriptions", { data: [row("person-120", "b")] });

    const devices = await readPushDevices(admin.client, crowd);

    const asked = admin.findCalls("push_subscriptions", "in").map(({ args }) => args[1]);
    expect(asked).toEqual([crowd.slice(0, 100), crowd.slice(100)]);
    expect([...(devices?.keys() ?? [])]).toEqual(["person-3", "person-120"]);
  });

  it("answers null when a read fails and asks nothing for nobody", async () => {
    const admin = createMockSupabase();
    admin.onTable("push_subscriptions", { error: { message: "db error" } });

    expect(await readPushDevices(admin.client, ["ana"])).toBeNull();
    expect(await readPushDevices(admin.client, [])).toEqual(new Map());
    expect(admin.findCalls("push_subscriptions", "in")).toHaveLength(1);
  });
});
