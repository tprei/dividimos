// Issue #475: no global RATE_LIMIT_DISABLED bypass here. A suite-wide
// bypass would make every future route-to-RPC enforcement test a false
// green. A test that genuinely does not exercise rate limiting may opt out
// only within its own isolated module/env scope (see
// src/lib/rate-limit.test.ts for the guarded non-production bypass itself).
import { afterAll, beforeAll, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";

vi.mock("server-only", () => ({}));

const REALTIME_MESSAGE_PARTITIONS = `
DO $$
DECLARE
  d date;
BEGIN
  FOR d IN
    SELECT generate_series((now() AT TIME ZONE 'utc')::date - 1, (now() AT TIME ZONE 'utc')::date + 3, interval '1 day')::date
  LOOP
    BEGIN
      EXECUTE format(
        'CREATE TABLE IF NOT EXISTS realtime.%I PARTITION OF realtime.messages FOR VALUES FROM (%L) TO (%L)',
        'messages_' || to_char(d, 'YYYY_MM_DD'), d, d + 1
      );
    EXCEPTION WHEN duplicate_table THEN
      NULL;
    END;
  END LOOP;
END $$`;

const REQUIRED_ENV_VARS = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
] as const;

const missingEnvVars = REQUIRED_ENV_VARS.filter(
  (name) => typeof process.env[name] !== "string" || process.env[name] === "",
);

// Integration CI sets INTEGRATION_STRICT=1 to fail closed instead of
// silently skipping every suite: an unprovisioned workflow must be red,
// not green. Stricter than hasRequiredEnv below, which keeps the legacy
// skip behavior: an empty value counts as missing only in strict mode.
if (process.env.INTEGRATION_STRICT === "1" && missingEnvVars.length > 0) {
  console.error(
    "::error::Integration execution requires NEXT_PUBLIC_SUPABASE_URL, " +
      "NEXT_PUBLIC_SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY " +
      `(missing: ${missingEnvVars.join(", ")})`,
  );
  process.exit(1);
}

const hasRequiredEnv =
  typeof process.env.NEXT_PUBLIC_SUPABASE_URL === "string" &&
  typeof process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY === "string" &&
  typeof process.env.SUPABASE_SERVICE_ROLE_KEY === "string";

if (!hasRequiredEnv) {
  console.warn(
    "[integration-setup] Missing required environment variables. " +
      "Integration tests will be skipped. " +
      "Run `supabase start` and ensure env vars are set.",
  );
}

export const adminClient = hasRequiredEnv
  ? createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
      { auth: { autoRefreshToken: false, persistSession: false } },
    )
  : null;

const testUserIds = new Set<string>();

export function registerTestUser(userId: string): void {
  testUserIds.add(userId);
}

export function unregisterTestUser(userId: string): void {
  testUserIds.delete(userId);
}

const exemptGroupIds = new Set<string>();

/**
 * Exempt a group from the ledger invariant sweep. Only for tests that
 * deliberately desynchronize the projection by writing around the RPCs.
 */
export function untrackTestGroup(groupId: string): void {
  exemptGroupIds.add(groupId);
}

export function isTestGroupExempt(groupId: string): boolean {
  return exemptGroupIds.has(groupId);
}

beforeAll(async () => {
  if (!hasRequiredEnv) return;

  const dbUrl = process.env.SUPABASE_DB_URL;
  if (dbUrl) {
    const client = new Client(dbUrl);
    await client.connect();
    try {
      await client.query("select 1 from public.groups limit 1");
    } catch (error) {
      await client.end();
      throw new Error(
        `[integration-setup] Database not ready: ${
          error instanceof Error ? error.message : error
        }. ` + "Ensure `supabase start` is running.",
      );
    }
    try {
      await client.query(REALTIME_MESSAGE_PARTITIONS);
    } finally {
      await client.end();
    }
  }

  if (!process.env.DEBUG) {
    vi.spyOn(console, "log").mockImplementation(() => {});
  }
});

afterAll(async () => {
  if (!hasRequiredEnv || testUserIds.size === 0) return;

  const userIds = Array.from(testUserIds);

  const dbUrl = process.env.SUPABASE_DB_URL;
  if (dbUrl) {
    const pgClient = new Client(dbUrl);
    await pgClient.connect();
    try {
      await pgClient.query("BEGIN");
      await pgClient.query(
        "DELETE FROM public.groups WHERE creator_id = ANY($1::uuid[])",
        [userIds],
      );
      await pgClient.query(
        "DELETE FROM public.vendor_charges WHERE user_id = ANY($1::uuid[])",
        [userIds],
      );
      await pgClient.query(
        "DELETE FROM public.push_subscriptions WHERE user_id = ANY($1::uuid[])",
        [userIds],
      );
      await pgClient.query(
        "DELETE FROM public.users WHERE id = ANY($1::uuid[])",
        [userIds],
      );
      await pgClient.query("COMMIT");
    } catch (error) {
      await pgClient.query("ROLLBACK").catch(() => {});
      console.error(
        "[integration-setup] Failed to clean up test data:",
        error instanceof Error ? error.message : error,
      );
    } finally {
      await pgClient.end();
    }
  } else {
    console.error(
      "[integration-setup] SUPABASE_DB_URL is not set; skipping database cleanup.",
    );
  }

  for (const userId of userIds) {
    const { error: authError } = await adminClient!.auth.admin.deleteUser(userId);
    if (authError) {
      console.error(
        `[integration-setup] Failed to clean up auth user ${userId}:`,
        authError.message,
      );
    }
  }

  testUserIds.clear();
});

export const isIntegrationTestReady = hasRequiredEnv;
