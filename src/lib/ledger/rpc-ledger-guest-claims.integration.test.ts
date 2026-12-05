import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { anonClient, registerKeys } from "@/lib/ledger/rpc-key-directory-test-support";
import { hex, rpcErrorCode, rpcOk } from "@/test/e2ee-rpc-test-support";
import { authenticateAs, createTestUser, withPg, type TestUser } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import type { Database } from "@/types/database";

type Client = SupabaseClient<Database>;
type Actor = { user: TestUser; client: Client; generation: number };

const sql = (text: string, values: unknown[] = []) => withPg((pg) => pg.query(text, values));

const signedActor = async (): Promise<Actor> => {
  const user = await createTestUser();
  const client = authenticateAs(user);
  return { user, client, generation: (await registerKeys(client)).generation };
};

const resolve = (token: string, client: Client = anonClient()) =>
  rpcOk<Record<string, unknown>>(client, "resolve_ledger_guest_claim", { p_token: token, p_preview_version: 2 });

const issueArgs = (guestId: string, overrides: Record<string, unknown> = {}) => ({
  p_guest_id: guestId,
  p_sealed_keyring: hex(64),
  p_sealed_preview: hex(96),
  p_expected_version_no: 1,
  p_current_epoch: 1,
  p_preview_schema: 2,
  ...overrides,
});

const issue = async (owner: Actor, guestId: string, overrides: Record<string, unknown> = {}) =>
  (await rpcOk<{ token: string }>(owner.client, "issue_ledger_guest_claim", issueArgs(guestId, overrides))).token;

const expectDead = async (client: Client, token: string) => {
  expect(await resolve(token)).toEqual({ status: "not_found" });
  expect(await rpcErrorCode(client, "redeem_ledger_guest_claim", { p_token: token })).toBe("invalid_token");
};

const append = (
  owner: Actor,
  groupId: string,
  expenseId: string,
  guestIds: string[],
  versionNo: number,
  lifecycle = "active",
) =>
  rpcOk(owner.client, "append_expense_version", {
    p_group_id: groupId,
    p_expense_id: expenseId,
    p_version_no: versionNo,
    p_epoch: 1,
    p_author_generation: owner.generation,
    p_schema_version: 1,
    p_lifecycle: lifecycle,
    p_participant_user_ids: [owner.user.id],
    p_money_ct: hex(64),
    p_content_ct: hex(96),
    p_prev_hash: hex(32),
    p_version_hash: hex(32),
    p_signature: hex(64),
    p_guest_ids: guestIds,
    p_client_id: versionNo === 1 ? crypto.randomUUID() : null,
    p_expected_version_no: versionNo === 1 ? null : versionNo - 1,
  });

async function fixture(owner: Actor) {
  // The parent group helper omits current_epoch, which groups_current_epoch_present rejects at this row.
  const { rows } = await withPg((pg) =>
    pg.query<{ id: string }>(
      "insert into public.groups (kind, name, creator_id, current_epoch) values ('group', 'Grupo teste', $1, 1) returning id",
      [owner.user.id],
    ),
  );
  const groupId = rows[0].id;
  await sql(
    "insert into public.group_members (group_id, user_id, status, accepted_at) values ($1, $2, 'accepted', now())",
    [groupId, owner.user.id],
  );
  const expenseId = crypto.randomUUID();
  const guestId = crypto.randomUUID();
  await append(owner, groupId, expenseId, [guestId], 1);
  return { groupId, expenseId, guestId };
}

describe.skipIf(!isIntegrationTestReady)("encrypted ledger guest capabilities", () => {
  it("treats an empty or blank token as unknown", async () => {
    const claimant = await signedActor();
    for (const token of ["", "   "]) {
      expect(await resolve(token)).toEqual({ status: "not_found" });
      expect(await rpcErrorCode(claimant.client, "redeem_ledger_guest_claim", { p_token: token })).toBe(
        "invalid_token",
      );
    }
  });

  it("refuses a guest claim by the bill's own participant with already_participant", async () => {
    const owner = await signedActor();
    const token = await issue(owner, (await fixture(owner)).guestId);
    expect(await rpcErrorCode(owner.client, "redeem_ledger_guest_claim", { p_token: token })).toBe(
      "already_participant",
    );
    expect(await resolve(token)).toMatchObject({ status: "ready" });
  });

  it("serves only sealed preview material and sequences the claim after membership without changing signed money", async () => {
    const [owner, claimant] = await Promise.all([signedActor(), signedActor()]);
    const stranger = authenticateAs(await createTestUser());
    const { groupId, expenseId, guestId } = await fixture(owner);
    const keyring = hex(64);
    const preview = hex(96);
    const token = await issue(owner, guestId, { p_sealed_keyring: keyring, p_sealed_preview: preview });
    expect(await resolve(token)).toMatchObject({
      status: "ready",
      guestId,
      versionNo: 1,
      sealedKeyring: keyring,
      sealedPreview: preview,
    });
    expect(await rpcErrorCode(claimant.client, "get_ledger_expense_context", { p_expense_id: expenseId })).toBe(
      "not_a_member",
    );
    const settlementId = crypto.randomUUID();
    await rpcOk(owner.client, "append_settlement", {
      p_group_id: groupId,
      p_settlement_id: settlementId,
      p_operation_id: crypto.randomUUID(),
      p_from_kind: "guest",
      p_from_id: guestId,
      p_to_user_id: owner.user.id,
      p_epoch: 1,
      p_author_generation: owner.generation,
      p_schema_version: 1,
      p_money_ct: hex(64),
      p_signature: hex(64),
      p_allow_overpay: false,
    });
    expect(await rpcOk(owner.client, "get_ledger_settlement_group", { p_settlement_id: settlementId })).toEqual({
      groupId,
    });
    const ack = await rpcOk(claimant.client, "redeem_ledger_guest_claim", { p_token: token });
    expect(await rpcOk(claimant.client, "redeem_ledger_guest_claim", { p_token: token })).toEqual(ack);
    expect(await resolve(token, claimant.client)).toMatchObject({ status: "ready" });
    expect(await rpcOk(claimant.client, "get_ledger_expense_context", { p_expense_id: expenseId })).toMatchObject({
      groupId,
    });
    expect(await resolve(token)).toEqual({ status: "already_claimed" });
    expect(await resolve(token, stranger)).toEqual({ status: "already_claimed" });
    expect(await rpcErrorCode(stranger, "redeem_ledger_guest_claim", { p_token: token })).toBe("already_claimed");
    expect(await rpcErrorCode(owner.client, "issue_ledger_guest_claim", issueArgs(guestId))).toBe(
      "guest_already_claimed",
    );
  });

  it("retires replaced, revoked, expired and rotated capabilities without resetting generation", async () => {
    const [owner, claimant] = await Promise.all([signedActor(), signedActor()]);
    const { groupId, guestId } = await fixture(owner);
    const first = await issue(owner, guestId);
    const second = await issue(owner, guestId);
    await expectDead(claimant.client, first);
    expect(await resolve(second)).toMatchObject({ status: "ready" });
    await rpcOk(owner.client, "revoke_ledger_guest_claim", { p_guest_id: guestId });
    await expectDead(claimant.client, second);
    const third = await issue(owner, guestId);
    await sql(
      "UPDATE guest_credentials.ledger_claim_tokens SET expires_at = clock_timestamp() - interval '1 second' WHERE guest_id = $1",
      [guestId],
    );
    await expectDead(claimant.client, third);
    const fourth = await issue(owner, guestId);
    await sql("UPDATE public.groups SET current_epoch = 2 WHERE id = $1", [groupId]);
    await expectDead(claimant.client, fourth);
    const { rows } = await sql("SELECT generation FROM guest_credentials.ledger_claim_tokens WHERE guest_id = $1", [
      guestId,
    ]);
    expect(rows).toEqual([{ generation: 4 }]);
    expect(await rpcErrorCode(owner.client, "issue_ledger_guest_claim", issueArgs(guestId))).toBe("stale_epoch");
  });

  it("does not hand out stale previews or redeem a deleted or dropped guest slot", async () => {
    const [owner, claimant] = await Promise.all([signedActor(), signedActor()]);
    const { groupId, expenseId, guestId } = await fixture(owner);
    const first = await issue(owner, guestId);
    await append(owner, groupId, expenseId, [guestId], 2);
    await expectDead(claimant.client, first);
    expect(await rpcErrorCode(owner.client, "issue_ledger_guest_claim", issueArgs(guestId))).toBe("stale_version");
    const second = await issue(owner, guestId, { p_expected_version_no: 2 });
    await append(owner, groupId, expenseId, [guestId], 3, "deleted");
    await expectDead(claimant.client, second);
    await append(owner, groupId, expenseId, [], 4);
    await expectDead(claimant.client, second);
  });

  it("gates management by accepted membership and redemption by capability, keys, and eligibility", async () => {
    const [owner, claimant, outsider] = await Promise.all([signedActor(), signedActor(), signedActor()]);
    const keyless = authenticateAs(await createTestUser());
    const { groupId, guestId } = await fixture(owner);
    const token = await issue(owner, guestId);
    expect(await rpcErrorCode(anonClient(), "issue_ledger_guest_claim", issueArgs(guestId))).toMatch(
      /permission denied/i,
    );
    expect(await rpcErrorCode(anonClient(), "redeem_ledger_guest_claim", { p_token: token })).toMatch(
      /permission denied/i,
    );
    expect(await rpcErrorCode(outsider.client, "issue_ledger_guest_claim", issueArgs(guestId))).toBe("not_a_member");
    expect(await rpcErrorCode(outsider.client, "revoke_ledger_guest_claim", { p_guest_id: guestId })).toBe(
      "not_a_member",
    );
    expect(await rpcErrorCode(keyless, "redeem_ledger_guest_claim", { p_token: token })).toBe("no_account_keys");
    expect(
      await rpcErrorCode(owner.client, "issue_ledger_guest_claim", issueArgs(guestId, { p_sealed_keyring: "\\x" })),
    ).toBe("invalid_argument");
    expect(
      await rpcErrorCode(owner.client, "issue_ledger_guest_claim", issueArgs(guestId, { p_sealed_preview: hex(4097) })),
    ).toBe("invalid_argument");
    await sql("INSERT INTO public.user_blocks (blocker_id, blocked_id) VALUES ($1, $2)", [
      owner.user.id,
      claimant.user.id,
    ]);
    expect(await rpcErrorCode(claimant.client, "redeem_ledger_guest_claim", { p_token: token })).toBe("member_excluded");
    await sql("DELETE FROM public.user_blocks WHERE blocker_id = $1", [owner.user.id]);
    await sql(
      "INSERT INTO public.group_member_exclusions (group_id, user_id, excluded_by, excluded_at) VALUES ($1, $2, $3, now())",
      [groupId, claimant.user.id, owner.user.id],
    );
    expect(await rpcErrorCode(claimant.client, "redeem_ledger_guest_claim", { p_token: token })).toBe("member_excluded");
    expect(await resolve(await issue(owner, guestId, { p_sealed_preview: hex(4096) }))).toMatchObject({
      status: "ready",
    });
  });
});
