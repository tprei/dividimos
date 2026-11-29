import { randomBytes, randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import {
  authenticateAs,
  createGroup,
  createTestUsers,
  expectRpcError,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";

const hex = (bytes: number) => `\\x${randomBytes(bytes).toString("hex")}`;
const ZERO_PREV_HASH = `\\x${"00".repeat(32)}`;

async function rpcOk(client: SupabaseClient, fn: string, args: Record<string, unknown>): Promise<void> {
  const { error } = await client.rpc(fn, args);
  if (error) throw new Error(`${fn} failed: ${error.message}`);
}

// Two users with account keys, so they can sit in a keyring and author bills.
async function pair(): Promise<[TestUser, TestUser]> {
  const [attacker, victim] = await createTestUsers(2);
  for (const user of [attacker, victim]) {
    await rpcOk(authenticateAs(user), "register_account_keys", {
      p_identity_public_key: hex(32),
      p_encryption_public_key: hex(32),
      p_endorsement: null,
      p_device_label: "Celular do teste",
    });
  }
  return [attacker, victim];
}

// The attacker invites the victim (pending) and seals the keyring for both members.
async function invitedGroup(attacker: TestUser, victim: TestUser): Promise<string> {
  const { groupId } = await createGroup(attacker, "Grupo teste", [victim.id]);
  const wraps = [attacker, victim].map((m) => ({
    epoch: 1,
    recipientId: m.id,
    recipientGeneration: 1,
    sealed: hex(48),
  }));
  await rpcOk(authenticateAs(attacker), "initialize_group_keyring", {
    p_group_id: groupId,
    p_wraps: wraps,
  });
  return groupId;
}

// Version 1 of a bill in `groupId` naming `named`; the author must be one of them.
async function appendBill(author: TestUser, groupId: string, named: TestUser[]): Promise<void> {
  await rpcOk(authenticateAs(author), "append_expense_version", {
    p_group_id: groupId, p_expense_id: randomUUID(), p_version_no: 1, p_epoch: 1,
    p_client_id: randomUUID(),
    p_author_generation: 1, p_schema_version: 1, p_lifecycle: "active",
    p_participant_user_ids: named.map((u) => u.id).sort(),
    p_money_ct: hex(64), p_content_ct: hex(128), p_prev_hash: ZERO_PREV_HASH,
    p_signature: hex(64), p_version_hash: hex(32), p_guest_ids: [],
  });
}

const block = (blocker: TestUser, blockedId: string): Promise<void> =>
  rpcOk(authenticateAs(blocker), "block_user", { p_user_id: blockedId });

const inviteStatus = (groupId: string, userId: string): Promise<string | null> =>
  withPg(async (db) => {
    const { rows } = await db.query<{ status: string }>(
      "select status::text as status from public.group_members where group_id = $1 and user_id = $2",
      [groupId, userId],
    );
    return rows[0]?.status ?? null;
  });

describe.skipIf(!isIntegrationTestReady)("block_user invitation guard", () => {
  it("keeps the invitation when the blocker is named on a bill in that group", async () => {
    const [attacker, victim] = await pair();
    const groupId = await invitedGroup(attacker, victim);
    await appendBill(attacker, groupId, [attacker, victim]);

    await block(victim, attacker.id);

    expect(await inviteStatus(groupId, victim.id)).toBe("invited");
  });

  it("drops the invitation when the group's bills do not name the blocker", async () => {
    const [attacker, victim] = await pair();
    const groupId = await invitedGroup(attacker, victim);
    await appendBill(attacker, groupId, [attacker]);

    await block(victim, attacker.id);

    expect(await inviteStatus(groupId, victim.id)).toBeNull();
  });

  it("matches bills to their own group only", async () => {
    const [attacker, victim] = await pair();
    const billed = await invitedGroup(attacker, victim);
    const unbilled = await invitedGroup(attacker, victim);
    await appendBill(attacker, billed, [attacker, victim]);

    await block(victim, attacker.id);

    expect(await inviteStatus(billed, victim.id)).toBe("invited");
    expect(await inviteStatus(unbilled, victim.id)).toBeNull();
  });

  it("rejects self-blocks and targets that are not onboarded users", async () => {
    const [user] = await createTestUsers(1);
    const client = authenticateAs(user);
    const self = await expectRpcError(client.rpc("block_user", { p_user_id: user.id }));
    const unknown = await expectRpcError(client.rpc("block_user", { p_user_id: randomUUID() }));
    expect(self).toBe("invalid_argument");
    expect(unknown).toBe("user_not_found");
  });

  it("denies callers without a session", async () => {
    const anon = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { auth: { persistSession: false } },
    );
    const error = await expectRpcError(anon.rpc("block_user", { p_user_id: randomUUID() }));
    expect(error).toMatch(/permission denied/);
  });
});
