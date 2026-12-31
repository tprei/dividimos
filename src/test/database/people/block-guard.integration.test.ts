import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  anonymousVisitor,
  authenticateAs,
  createTestUsers,
  expectRpcError,
  memberStatuses,
  type TestUser,
} from "@/test/integration-helpers";
import { createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import { hex, rpcOk } from "@/test/e2ee-rpc-test-support";
import { isIntegrationTestReady } from "@/test/integration-setup";

const ZERO_PREV_HASH = `\\x${"00".repeat(32)}`;

// Keys come from the actor during keyed setup; raw registration here would conflict with it.
async function pair(): Promise<[TestUser, TestUser]> {
  const [attacker, victim] = await createTestUsers(2);
  return [attacker, victim];
}

// The attacker invites the victim (pending) and seals the keyring for both members.
async function invitedGroup(attacker: TestUser, victim: TestUser): Promise<string> {
  return createKeyedGroup({ owner: attacker, accepted: [], invited: [victim], name: "Grupo teste" });
}

// Version 1 of a bill in `groupId` naming `named`; the author must be one of them.
async function appendBill(author: TestUser, groupId: string, named: TestUser[]): Promise<void> {
  await rpcOk(authenticateAs(author), "append_expense_version", {
    p_group_id: groupId,
    p_expense_id: randomUUID(),
    p_version_no: 1,
    p_epoch: 1,
    p_client_id: randomUUID(),
    p_author_generation: 1,
    p_schema_version: 1,
    p_lifecycle: "active",
    p_participant_user_ids: named.map((u) => u.id).sort(),
    p_money_ct: hex(64),
    p_content_ct: hex(128),
    p_prev_hash: ZERO_PREV_HASH,
    p_signature: hex(64),
    p_version_hash: hex(32),
    p_guest_ids: [],
  });
}

const block = (blocker: TestUser, blockedId: string): Promise<void> =>
  rpcOk(authenticateAs(blocker), "block_user", { p_user_id: blockedId });

describe.skipIf(!isIntegrationTestReady)("block_user invitation guard", () => {
  it("keeps the invitation when the blocker is named on a bill in that group", async () => {
    const [attacker, victim] = await pair();
    const groupId = await invitedGroup(attacker, victim);
    await appendBill(attacker, groupId, [attacker, victim]);

    await block(victim, attacker.id);

    expect((await memberStatuses(groupId)).get(victim.id)).toBe("invited");
  });

  it("drops the invitation when the group's bills do not name the blocker", async () => {
    const [attacker, victim] = await pair();
    const groupId = await invitedGroup(attacker, victim);
    await appendBill(attacker, groupId, [attacker]);

    await block(victim, attacker.id);

    expect((await memberStatuses(groupId)).get(victim.id)).toBeUndefined();
  });

  it("matches bills to their own group only", async () => {
    const [attacker, victim] = await pair();
    const billed = await invitedGroup(attacker, victim);
    const unbilled = await invitedGroup(attacker, victim);
    await appendBill(attacker, billed, [attacker, victim]);

    await block(victim, attacker.id);

    expect((await memberStatuses(billed)).get(victim.id)).toBe("invited");
    expect((await memberStatuses(unbilled)).get(victim.id)).toBeUndefined();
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
    const anon = anonymousVisitor();
    const error = await expectRpcError(anon.rpc("block_user", { p_user_id: randomUUID() }));
    expect(error).toMatch(/permission denied/);
  });
});
