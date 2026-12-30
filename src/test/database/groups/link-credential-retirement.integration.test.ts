import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import { decodeInviteLink } from "@/groups/infrastructure/invite-wire";
import { inviteLinkArgs } from "@/test/e2ee-actor";
import { epochProofArgs } from "@/test/e2ee-actor-keyring";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  authenticateAs,
  createE2eeActor,
  createGroupArgs,
  createTestUsers,
  dmArgs,
  expectRpcError,
  rpcDecoded,
  requireGroupRotation,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";

type LinkState = { active: boolean; uses: number; sealed: boolean };

function anonClient(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("the anon client needs the Supabase URL and anon key");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function rpcOk(client: SupabaseClient, fn: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await client.rpc(fn, args);
  if (error) throw new Error(`${fn} failed: ${error.message}`);
  return data;
}

function rpcErrorCode(client: SupabaseClient, fn: string, args: Record<string, unknown>): Promise<string> {
  return expectRpcError(Promise.resolve(client.rpc(fn, args)));
}

function preview(token: string): Promise<unknown> {
  return rpcOk(anonClient(), "preview_invite_link", { p_token: token, p_preview_version: 1 });
}

async function keyedGroup(creator: TestUser): Promise<string> {
  const owner = await createE2eeActor(creator);
  const { groupId } = await rpcDecoded(
    owner.client,
    "create_group",
    await createGroupArgs(creator, "Pizza"),
    decodeMutationAck,
  );
  return groupId;
}

async function createLink(
  owner: TestUser,
  groupId: string,
  options: { maxUses?: number } = {},
): Promise<{ token: string; linkKey: string }> {
  const link = await inviteLinkArgs(await createE2eeActor(owner), groupId, options);
  const { token } = await rpcDecoded(authenticateAs(owner), "create_invite_link", link.args, decodeInviteLink);
  return { token, linkKey: link.linkKey };
}

async function linkState(token: string): Promise<LinkState> {
  return withPg(async (db) => {
    const {
      rows: [row],
    } = await db.query<LinkState>(
      "SELECT is_active AS active, use_count AS uses, sealed_keyring IS NOT NULL AS sealed FROM public.group_invite_links WHERE token = $1",
      [token],
    );
    return row;
  });
}

async function currentEpoch(groupId: string): Promise<number> {
  return withPg(async (db) => {
    const {
      rows: [row],
    } = await db.query<{ epoch: number }>("SELECT current_epoch AS epoch FROM public.groups WHERE id = $1", [groupId]);
    return row.epoch;
  });
}

describe.skipIf(!isIntegrationTestReady)("link credential retirement", () => {
  it("retires every link keyring when a committed rotation completes", async () => {
    const [ana] = await createTestUsers(1);
    const groupId = await keyedGroup(ana);
    const { token } = await createLink(ana, groupId);

    const owner = await createE2eeActor(ana);
    await requireGroupRotation(groupId);
    expect(await owner.rotate(groupId)).toBe(2);
    expect(await linkState(token)).toEqual({ active: false, uses: 0, sealed: false });
  });

  it("retires every link keyring when a direct rotation RPC completes", async () => {
    const [ana] = await createTestUsers(1);
    const groupId = await keyedGroup(ana);
    const { token } = await createLink(ana, groupId);
    const owner = await createE2eeActor(ana);
    const { wraps, proof } = await owner.prepareKeyring({ groupId, epoch: 2, recipients: [owner.publicKey()] });

    await requireGroupRotation(groupId);
    await rpcOk(authenticateAs(ana), "rotate_group_epoch", {
      p_group_id: groupId,
      p_expected_epoch: 1,
      p_wraps: wraps,
      ...epochProofArgs(proof),
    });
    expect(await currentEpoch(groupId)).toBe(2);
    expect(await linkState(token)).toEqual({ active: false, uses: 0, sealed: false });
  });

  it("refuses rotation of a closed direct message before the epoch moves", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const { groupId } = await rpcDecoded(
      authenticateAs(ana),
      "get_or_create_dm",
      await dmArgs(ana, bruno.id),
      decodeMutationAck,
    );
    await withPg((db) => db.query("UPDATE public.groups SET dm_closed_at = now() WHERE id = $1", [groupId]));

    const owner = await createE2eeActor(ana);
    const brunoActor = await createE2eeActor(bruno);
    const { wraps, proof } = await owner.prepareKeyring({
      groupId,
      epoch: 2,
      recipients: [owner.publicKey(), brunoActor.publicKey()],
    });
    expect(
      await rpcErrorCode(authenticateAs(ana), "rotate_group_epoch", {
        p_group_id: groupId,
        p_expected_epoch: 1,
        p_wraps: wraps,
        ...epochProofArgs(proof),
      }),
    ).toBe("dm_closed");

    await expect(owner.rotate(groupId)).rejects.toMatchObject({ code: "dm_closed" });
    expect(await currentEpoch(groupId)).toBe(1);
  });

  it("refuses link retirement and replacement from a non-member", async () => {
    const [ana, eve] = await createTestUsers(2);
    const groupId = await keyedGroup(ana);
    const link = await inviteLinkArgs(await createE2eeActor(ana), groupId);
    const { token } = await rpcDecoded(authenticateAs(ana), "create_invite_link", link.args, decodeInviteLink);
    const outsider = authenticateAs(eve);

    const owner = await createE2eeActor(ana);
    const { wraps, proof } = await owner.prepareKeyring({ groupId, epoch: 2, recipients: [owner.publicKey()] });
    expect(
      await rpcErrorCode(outsider, "rotate_group_epoch", {
        p_group_id: groupId,
        p_expected_epoch: 1,
        p_wraps: wraps,
        ...epochProofArgs(proof),
      }),
    ).toBe("not_a_member");
    expect(await rpcErrorCode(outsider, "deactivate_invite_link", { p_group_id: groupId })).toBe("not_a_member");
    expect(await rpcErrorCode(outsider, "create_invite_link", link.args)).toBe("not_a_member");
    expect(await linkState(token)).toEqual({ active: true, uses: 0, sealed: true });
    expect(await currentEpoch(groupId)).toBe(1);
  });

  it("retires the link keyring when the group deactivates its links", async () => {
    const [ana] = await createTestUsers(1);
    const groupId = await keyedGroup(ana);
    const { token } = await createLink(ana, groupId);

    await rpcOk(authenticateAs(ana), "deactivate_invite_link", { p_group_id: groupId });
    expect(await linkState(token)).toEqual({ active: false, uses: 0, sealed: false });
  });

  it("retires the previous link keyring when a new keyed link is created", async () => {
    const [ana] = await createTestUsers(1);
    const groupId = await keyedGroup(ana);
    const first = await createLink(ana, groupId);
    const second = await createLink(ana, groupId);

    expect(await linkState(first.token)).toEqual({ active: false, uses: 0, sealed: false });
    expect(await linkState(second.token)).toEqual({ active: true, uses: 0, sealed: true });
  });

  it("retires a keyed link in the join that spends its last use", async () => {
    const [ana, bruno, carla, diego] = await createTestUsers(4);
    const groupId = await keyedGroup(ana);
    const link = await inviteLinkArgs(await createE2eeActor(ana), groupId, { maxUses: 2 });
    const { token } = await rpcDecoded(authenticateAs(ana), "create_invite_link", link.args, decodeInviteLink);

    await (await createE2eeActor(bruno)).joinByLink({ token, linkKey: link.linkKey });
    expect(await linkState(token)).toEqual({ active: true, uses: 1, sealed: true });

    await (await createE2eeActor(carla)).joinByLink({ token, linkKey: link.linkKey });
    expect(await linkState(token)).toEqual({ active: false, uses: 2, sealed: false });

    expect(await rpcErrorCode(authenticateAs(diego), "join_via_link", { p_token: token })).toBe("invalid_link");
  });

  it("retires dead link keyrings when their token is previewed", async () => {
    const [ana] = await createTestUsers(1);
    const groupId = await keyedGroup(ana);

    const expired = await createLink(ana, groupId);
    await withPg((db) =>
      db.query("UPDATE public.group_invite_links SET expires_at = now() - interval '1 second' WHERE token = $1", [
        expired.token,
      ]),
    );
    expect(await preview(expired.token)).toMatchObject({ valid: false, sealedKeyring: null });
    expect(await linkState(expired.token)).toEqual({ active: false, uses: 0, sealed: false });

    const exhausted = await createLink(ana, groupId, { maxUses: 1 });
    await withPg((db) =>
      db.query("UPDATE public.group_invite_links SET use_count = max_uses WHERE token = $1", [exhausted.token]),
    );
    expect(await linkState(exhausted.token)).toEqual({ active: true, uses: 1, sealed: true });
    expect(await preview(exhausted.token)).toMatchObject({ valid: false, sealedKeyring: null });
    expect(await linkState(exhausted.token)).toEqual({ active: false, uses: 1, sealed: false });

    const live = await createLink(ana, groupId);
    expect(await preview(live.token)).toMatchObject({ valid: true });
    expect(await linkState(live.token)).toEqual({ active: true, uses: 0, sealed: true });
  });

  it("refuses an inactive link that still holds its sealed keyring", async () => {
    const [ana] = await createTestUsers(1);
    const groupId = await keyedGroup(ana);
    const { token } = await createLink(ana, groupId);

    await expect(
      withPg((db) => db.query("UPDATE public.group_invite_links SET is_active = false WHERE token = $1", [token])),
    ).rejects.toMatchObject({ code: "23514", constraint: "group_invite_links_inactive_without_keyring" });
    expect(await linkState(token)).toEqual({ active: true, uses: 0, sealed: true });
  });
});
