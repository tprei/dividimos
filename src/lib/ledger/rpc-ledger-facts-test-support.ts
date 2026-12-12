import { createHash, randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  authenticateAs,
  createE2eeActor,
  createTestUsers,
  resetRateLimit,
  type TestUser,
} from "@/test/integration-helpers";
import { hex } from "@/test/e2ee-rpc-test-support";

export type LedgerFactUsers = {
  alice: TestUser;
  bruno: TestUser;
  carla: TestUser;
  dora: TestUser;
  aliceClient: SupabaseClient;
  brunoClient: SupabaseClient;
  carlaClient: SupabaseClient;
};

export function anonymousClient(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("Missing integration Supabase credentials");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export const ZERO_PREV_HASH = "\\x" + "00".repeat(32);

export function sha256Hex(wireBytea: string): string {
  const raw = Buffer.from(wireBytea.replace(/^\\x/, ""), "hex");
  return `\\x${createHash("sha256").update(raw).digest("hex")}`;
}

export function sortedIds(ids: string[]): string[] {
  return [...ids].sort();
}

async function registerAccountKeys(users: TestUser[]): Promise<void> {
  await Promise.all(users.map((user) => createE2eeActor(user)));
}

export interface AppendVersionResult {
  expenseId: string;
  versionNo: number;
  ledgerVersion: number;
  eventId: number | null;
}

export function versionArgs(
  groupId: string,
  input: {
    expenseId?: string;
    clientId?: string;
    versionNo?: number;
    expected?: number | null;
    participants?: string[];
    lifecycle?: "active" | "deleted";
    guestIds?: string[];
    receiptDigest?: string | null;
    moneyCt?: string;
    contentCt?: string;
    prevHash?: string;
    versionHash?: string;
    epoch?: number;
    generation?: number;
    schemaVersion?: number;
  } = {},
): Record<string, unknown> {
  const expected = input.expected === undefined ? null : input.expected;
  return {
    p_group_id: groupId,
    p_expense_id: input.expenseId ?? randomUUID(),
    p_client_id: input.clientId ?? randomUUID(),
    p_version_no: input.versionNo ?? 1,
    p_expected_version_no: expected,
    p_epoch: input.epoch ?? 1,
    p_author_generation: input.generation ?? 1,
    p_schema_version: input.schemaVersion ?? 1,
    p_lifecycle: input.lifecycle ?? "active",
    p_participant_user_ids: input.participants ?? [],
    p_money_ct: input.moneyCt ?? hex(64),
    p_content_ct: input.contentCt ?? hex(128),
    p_prev_hash: input.prevHash ?? ZERO_PREV_HASH,
    p_signature: hex(64),
    p_version_hash: input.versionHash ?? hex(32),
    p_receipt_digest: input.receiptDigest ?? null,
    p_guest_ids: input.guestIds ?? [],
  };
}

export async function setupLedgerFactUsers(): Promise<LedgerFactUsers> {
  const [alice, bruno, carla, dora] = await createTestUsers(4);
  const aliceClient = authenticateAs(alice);
  const brunoClient = authenticateAs(bruno);
  const carlaClient = authenticateAs(carla);
  await Promise.all(
    [alice, bruno, carla, dora].map((user) => resetRateLimit("account_keys.register", user.id)),
  );
  await registerAccountKeys([alice, bruno, carla, dora]);
  return { alice, bruno, carla, dora, aliceClient, brunoClient, carlaClient };
}
