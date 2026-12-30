import { beforeAll, describe, expect, it, vi } from "vitest";
import * as z from "zod/mini";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { forceLockContentionRace } from "@/test/db-race-barrier";
import type { Database } from "@/shared/backend/database";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  authenticateAs,
  createTestUsers,
  decodeRpcData,
  expectRpcError,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";
import type { ValidationResult } from "@/shared/kernel/result";
import { decodeWire, WireBool, WireId, type WireIssue } from "@/shared/kernel/wire";
import { readPushDevices } from "@/notifications/server/push-devices";
import { hashEndpoint } from "@/shared/backend/server-secrets";

vi.mock("server-only", () => ({}));

type ClaimResult = { subscriptionId: string; transferred: boolean };
const SEALED = `v1.k1.${"A".repeat(16)}.${"A".repeat(22)}`;

const ClaimResultSchema = z.strictObject({ subscriptionId: WireId, transferred: WireBool });

function decodeClaimResult(
  raw: unknown,
): ValidationResult<ClaimResult, WireIssue> {
  return decodeWire(ClaimResultSchema, raw, ["claim"]);
}

function serviceClient(): SupabaseClient<Database> {
  return createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } },
  );
}

async function claim(
  client: SupabaseClient<Database>,
  userId: string,
  endpoint: string,
  channel: "web" | "fcm" = "web",
): Promise<ClaimResult> {
  const { data, error } = await client.rpc("claim_push_subscription", {
    p_user_id: userId,
    p_channel: channel,
    p_endpoint_digest: hashEndpoint(endpoint),
    p_subscription_encrypted: SEALED,
  });
  if (error) throw new Error(error.message);
  return decodeRpcData("claim_push_subscription", data, decodeClaimResult);
}

async function ownersOf(endpoint: string): Promise<string[]> {
  return withPg(async (pg) => {
    const result = await pg.query<{ user_id: string }>(
      "SELECT user_id FROM push_subscriptions WHERE endpoint_digest = decode($1, 'hex')",
      [hashEndpoint(endpoint).slice(2)],
    );
    return result.rows.map((row) => row.user_id);
  });
}

describe.skipIf(!isIntegrationTestReady)("claim_push_subscription", () => {
  let userA: TestUser;
  let userB: TestUser;
  let service: SupabaseClient<Database>;

  beforeAll(async () => {
    [userA, userB] = await createTestUsers(2);
    service = serviceClient();
  });

  it("gives one endpoint exactly one owner", async () => {
    const endpoint = `https://push.example.com/${crypto.randomUUID()}`;

    const first = await claim(service, userA.id, endpoint);
    expect(first.transferred).toBe(false);
    expect(await ownersOf(endpoint)).toEqual([userA.id]);

    // The same physical device now belongs to B, so A stops receiving.
    const second = await claim(service, userB.id, endpoint);
    expect(second.transferred).toBe(true);
    expect(await ownersOf(endpoint)).toEqual([userB.id]);
    expect(second.subscriptionId).toBe(first.subscriptionId);
  });

  it("hands the sender each person's own devices from one read, the last updated first", async () => {
    const [ana, bia, caio] = await createTestUsers(3);
    const endpoint = () => `https://push.example.com/${crypto.randomUUID()}`;
    const phone = await claim(service, ana.id, endpoint());
    const biasPhone = endpoint();
    const { subscriptionId } = await claim(service, bia.id, biasPhone, "fcm");
    const laptop = await claim(service, ana.id, endpoint());

    const devices = await readPushDevices(service, [ana.id, bia.id, caio.id]);

    expect(devices?.get(ana.id)?.map(({ id }) => id)).toEqual([laptop.subscriptionId, phone.subscriptionId]);
    expect(devices?.get(bia.id)).toEqual([
      { id: subscriptionId, channel: "fcm", subscription_encrypted: SEALED, endpoint_digest: hashEndpoint(biasPhone) },
    ]);
    expect(devices?.has(caio.id)).toBe(false);
  });

  it("re-claiming for the same account is not a transfer and stays one row", async () => {
    const endpoint = `https://push.example.com/${crypto.randomUUID()}`;

    await claim(service, userA.id, endpoint);
    const again = await claim(service, userA.id, endpoint, "fcm");

    expect(again.transferred).toBe(false);
    expect(await ownersOf(endpoint)).toEqual([userA.id]);
  });

  it("settles simultaneous claims into one row with one owner", async () => {
    const databaseUrl = process.env.SUPABASE_DB_URL ?? "";
    if (!databaseUrl) throw new Error("SUPABASE_DB_URL is required for contention tests");

    const endpoint = `https://push.example.com/${crypto.randomUUID()}`;
    const initial = await claim(service, userA.id, endpoint);
    expect(initial.transferred).toBe(false);

    // The upsert locks the row behind the unique endpoint_digest, so holding
    // that exact row forces B's transfer and A's refresh to queue inside
    // PostgreSQL. The `transferred` read is race-dependent, so only the
    // stored outcome is pinned.
    const hexDigest = hashEndpoint(endpoint).slice(2);
    const { result, contention } = await forceLockContentionRace(
      databaseUrl,
      {
        lockSql:
          "select id from public.push_subscriptions where endpoint_digest = decode($1, 'hex') for update",
        lockParams: [hexDigest],
        queryContains: ["claim_push_subscription"],
        expectedRacers: 2,
      },
      () =>
        Promise.allSettled([
          claim(service, userB.id, endpoint),
          claim(service, userA.id, endpoint, "fcm"),
        ]),
    );

    expect(contention.observed).toBe(true);
    const claims = result.map((outcome) => {
      if (outcome.status === "rejected") throw new Error(String(outcome.reason));
      return outcome.value;
    });
    // Both claims address the same row: a transfer never duplicates or
    // renames it.
    for (const outcome of claims) {
      expect(outcome.subscriptionId).toBe(initial.subscriptionId);
    }

    const rows = await withPg(async (pg) => {
      const stored = await pg.query<{ id: string; user_id: string }>(
        "select id, user_id from push_subscriptions where endpoint_digest = decode($1, 'hex')",
        [hexDigest],
      );
      return stored.rows;
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).toBe(initial.subscriptionId);
    // Exactly one of the two claimants ends up holding the endpoint.
    expect([userA.id, userB.id]).toContain(rows[0]!.user_id);
    expect(await ownersOf(endpoint)).toEqual([rows[0]!.user_id]);
  });

  it("keeps distinct endpoints of one account independent", async () => {
    const phone = `https://push.example.com/${crypto.randomUUID()}`;
    const laptop = `https://push.example.com/${crypto.randomUUID()}`;

    await claim(service, userA.id, phone);
    await claim(service, userA.id, laptop);

    expect(await ownersOf(phone)).toEqual([userA.id]);
    expect(await ownersOf(laptop)).toEqual([userA.id]);
  });

  it("evicts the least recently updated subscription past ten devices", async () => {
    const oldest = `https://push.example.com/${crypto.randomUUID()}`;
    await claim(service, userA.id, oldest);

    const newer = [oldest];
    for (let i = 0; i < 10; i++) {
      const endpoint = `https://push.example.com/${crypto.randomUUID()}`;
      newer.push(endpoint);
      await claim(service, userA.id, endpoint);
    }

    const stored = await withPg(async (pg) => {
      const rows = await pg.query<{ digest: string }>(
        `select encode(endpoint_digest, 'hex') as digest
         from push_subscriptions
         where user_id = $1`,
        [userA.id],
      );
      return rows.rows.map((row) => row.digest);
    });

    expect(stored).toHaveLength(10);
    expect(stored).not.toContain(hashEndpoint(oldest).slice(2));
    expect(stored).toContain(hashEndpoint(newer[10]!).slice(2));
  });

  it("rejects a subscription ciphertext beyond the stored size bound", async () => {
    const endpoint = `https://push.example.com/${crypto.randomUUID()}`;

    expect(
      await expectRpcError(
        service.rpc("claim_push_subscription", {
          p_user_id: userA.id,
          p_channel: "web",
          p_endpoint_digest: hashEndpoint(endpoint),
          p_subscription_encrypted: "x".repeat(16385),
        }),
      ),
    ).toContain("push_subscriptions_secret_v1");

    expect(await ownersOf(endpoint)).toEqual([]);
  });

  it("rejects an unknown owner and an unknown channel", async () => {
    const endpoint = `https://push.example.com/${crypto.randomUUID()}`;
    expect(
      await expectRpcError(
        service.rpc("claim_push_subscription", {
          p_user_id: crypto.randomUUID(),
          p_channel: "web",
          p_endpoint_digest: hashEndpoint(endpoint),
          p_subscription_encrypted: SEALED,
        }),
      ),
    ).toContain("user_not_found");

    expect(
      await expectRpcError(
        service.rpc("claim_push_subscription", {
          p_user_id: userA.id,
          p_channel: "sms",
          p_endpoint_digest: hashEndpoint(endpoint),
          p_subscription_encrypted: SEALED,
        }),
      ),
    ).toContain("invalid_argument");

    expect(await ownersOf(endpoint)).toEqual([]);
  });

  it("is not callable by a signed-in user", async () => {
    const client = authenticateAs(userA);
    const endpoint = `https://push.example.com/${crypto.randomUUID()}`;

    const { error } = await client.rpc("claim_push_subscription", {
      p_user_id: userA.id,
      p_channel: "web",
      p_endpoint_digest: hashEndpoint(endpoint),
      p_subscription_encrypted: SEALED,
    });

    expect(error).not.toBeNull();
    expect(await ownersOf(endpoint)).toEqual([]);
  });
});
