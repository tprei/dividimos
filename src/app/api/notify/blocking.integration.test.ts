import { beforeEach, describe, expect, it, vi } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { adminClient, isIntegrationTestReady } from "@/test/integration-setup";
import { createE2eeActor, createTestUsers, withPg, type TestUser } from "@/test/integration-helpers";
import { createKeyedGroup, splitExpense } from "@/test/e2ee-actor-fixtures";

const mockNotifyUser = vi.hoisted(() =>
  vi.fn<(userId: string, payload: unknown) => Promise<{ sent: number; cleaned: number; failed: number }>>(async () => ({
    sent: 1,
    cleaned: 0,
    failed: 0,
  })),
);

vi.mock("@/notifications/server/notify-user", () => ({
  notifyUser: (userId: string, payload: unknown) => mockNotifyUser(userId, payload),
}));

const actorSession = vi.hoisted(() => ({
  current: null as SupabaseClient | null,
}));

vi.mock("@/shared/backend/supabase-server", () => ({
  createClient: async () => actorSession.current,
}));

vi.mock("@/shared/backend/supabase-admin", () => ({
  createAdminClient: () => adminClient,
}));

vi.mock("@/shared/backend/rate-limit", () => ({
  enforceRateLimit: async () => {},
}));

import { POST } from "./route";

function browserClient(): SupabaseClient {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function signInAs(user: TestUser): Promise<SupabaseClient> {
  const client = browserClient();
  const { error } = await client.auth.setSession({
    access_token: user.accessToken!,
    refresh_token: user.refreshToken!,
  });
  if (error) {
    throw new Error(`fixture failure: could not sign in ${user.handle}`);
  }
  return client;
}

async function blockAs(user: TestUser, targetId: string): Promise<void> {
  const client = await signInAs(user);
  const { error } = await client.rpc("block_user", { p_user_id: targetId });
  if (error) {
    throw new Error(`block_user failed: ${error.message}`);
  }
}

function notifyRequest(eventId: number): Request {
  return new Request("http://localhost/api/notify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ eventId }),
  });
}

async function notifiedAt(eventId: number): Promise<string | null> {
  return withPg(async (db) => {
    const result = await db.query<{ notified_at: string | null }>(
      "select notified_at from public.group_events where id = $1",
      [eventId],
    );
    return result.rows[0].notified_at;
  });
}

function storedEvent(eventId: number | null): number {
  if (eventId === null) throw new Error("the append stored no event");
  return eventId;
}

describe.skipIf(!isIntegrationTestReady)("notify route — blocked recipients", () => {
  beforeEach(() => {
    mockNotifyUser.mockClear();
    mockNotifyUser.mockResolvedValue({ sent: 1, cleaned: 0, failed: 0 });
  });

  it("suppresses a queued pre-block event at dispatch while delivering to an allowed recipient", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno, carla], name: "Grupo push" });
    const expense = splitExpense(groupId, [bruno.id, ana.id, carla.id], [3000, 3000, 3000]);
    const created = await (await createE2eeActor(bruno)).createExpense(expense);
    const eventId = storedEvent(created.eventId);

    await blockAs(ana, bruno.id);

    actorSession.current = await signInAs(bruno);
    const res = await POST(notifyRequest(eventId));

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ sent: 1, recipients: 1 });
    expect(mockNotifyUser.mock.calls).toEqual([
      [
        carla.id,
        {
          title: "Dividimos",
          body: "Nova atividade em um grupo",
          url: `/app/bill/${expense.expenseId}`,
          tag: `event-${eventId}`,
        },
      ],
    ]);
    expect(await notifiedAt(eventId)).not.toBeNull();
  });

  it("does not suppress the reverse direction unless that recipient also blocked the actor", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno, carla], name: "Grupo reverso" });
    const expense = splitExpense(groupId, [ana.id, bruno.id, carla.id], [2000, 2000, 2000]);
    const created = await (await createE2eeActor(ana)).createExpense(expense);
    const eventId = storedEvent(created.eventId);

    await blockAs(ana, bruno.id);

    actorSession.current = await signInAs(ana);
    const res = await POST(notifyRequest(eventId));

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ sent: 2, recipients: 2 });
    expect(mockNotifyUser.mock.calls.map((call) => call[0]).sort()).toEqual([bruno.id, carla.id].sort());
    for (const [, payload] of mockNotifyUser.mock.calls) {
      expect(payload).toEqual({
        title: "Dividimos",
        body: "Nova atividade em um grupo",
        url: `/app/bill/${expense.expenseId}`,
        tag: `event-${eventId}`,
      });
    }
  });

  it("keeps notification-preference suppression alongside blocking", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno, carla], name: "Grupo preferências" });
    const created = await (
      await createE2eeActor(bruno)
    ).createExpense(splitExpense(groupId, [bruno.id, ana.id, carla.id], [2000, 2000, 2000]));
    const eventId = storedEvent(created.eventId);

    const { error } = await adminClient!
      .from("users")
      .update({ notification_preferences: { expenses: false } })
      .eq("id", carla.id);
    expect(error).toBeNull();
    await blockAs(ana, bruno.id);

    actorSession.current = await signInAs(bruno);
    const res = await POST(notifyRequest(eventId));

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ sent: 0, recipients: 0 });
    expect(mockNotifyUser).not.toHaveBeenCalled();
  });

  it("returns no targets without disclosing the block and keeps the claim consumed", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno], name: "Grupo silencioso" });
    const created = await (
      await createE2eeActor(bruno)
    ).createExpense(splitExpense(groupId, [bruno.id, ana.id], [2000, 2000]));
    const eventId = storedEvent(created.eventId);

    await blockAs(ana, bruno.id);

    actorSession.current = await signInAs(bruno);
    const res = await POST(notifyRequest(eventId));

    expect(res.status).toBe(200);
    const json = (await res.json()) as Record<string, unknown>;
    expect(json).toMatchObject({ sent: 0, recipients: 0 });
    expect(await notifiedAt(eventId)).not.toBeNull();
  });
});
