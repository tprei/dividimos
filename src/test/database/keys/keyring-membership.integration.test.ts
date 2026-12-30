import { describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { forceLockContentionRace } from "@/test/db-race-barrier";
import { inviteLinkArgs } from "@/test/e2ee-actor";
import { createKeyedGroup, lunchExpense } from "@/test/e2ee-actor-fixtures";
import { epochProofArgs } from "@/test/e2ee-actor-keyring";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  authenticateAs,
  createE2eeActor,
  createGroupArgs,
  createTestUsers,
  dmArgs,
  expectRpcError,
  inviteArgs,
  requireGroupRotation,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";

type RpcResult<T> = { data: T | null; error: { message: string } | null };

async function rpcOk<T>(client: SupabaseClient, fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = (await client.rpc(fn, args)) as RpcResult<T>;
  if (error) throw new Error(`${fn} failed: ${error.message}`);
  return data as T;
}

function rpcErrorCode(client: SupabaseClient, fn: string, args: Record<string, unknown>): Promise<string> {
  return expectRpcError(Promise.resolve(client.rpc(fn, args)));
}

function anonClient(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("the anon client needs the Supabase URL and anon key");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function currentEpoch(groupId: string): Promise<number | null> {
  const result = await withPg((db) =>
    db.query<{ current_epoch: number | null }>("select current_epoch from public.groups where id = $1", [groupId]),
  );
  return result.rows[0].current_epoch;
}

async function wrapCount(groupId: string, recipientId: string): Promise<number> {
  const result = await withPg((db) =>
    db.query<{ count: string }>("select count(*) from public.keyring_wraps where group_id = $1 and recipient_id = $2", [
      groupId,
      recipientId,
    ]),
  );
  return Number(result.rows[0].count);
}

async function rotateTo(actor: TestUser, groupId: string, members: readonly TestUser[], epoch: number): Promise<void> {
  const owner = await createE2eeActor(actor);
  const recipients = await Promise.all(members.map(async (member) => (await createE2eeActor(member)).publicKey()));
  const { proof, wraps } = await owner.prepareKeyring({ groupId, epoch, recipients });
  await rpcOk(authenticateAs(actor), "rotate_group_epoch", {
    p_group_id: groupId,
    p_expected_epoch: epoch - 1,
    p_wraps: wraps,
    ...epochProofArgs(proof),
  });
}

async function rotationRequiredAt(groupId: string): Promise<string | null> {
  const result = await withPg((db) =>
    db.query<{ rotation_required_at: string | null }>(
      "select rotation_required_at::text from public.groups where id = $1",
      [groupId],
    ),
  );
  return result.rows[0].rotation_required_at;
}

async function keyringBroadcasts(topic: string): Promise<number> {
  const result = await withPg((db) =>
    db.query<{ count: string }>("select count(*) from realtime.messages where topic = $1 and event = 'keyring'", [
      topic,
    ]),
  );
  return Number(result.rows[0].count);
}

type Budget = "keyring.departure" | "keyring.decline";

async function seedBudget(bucket: Budget, userId: string, count: number, ageSeconds = 0): Promise<void> {
  await withPg((db) =>
    db.query(
      `
    INSERT INTO public.rate_limit_counters (bucket, subject, window_start, count)
    VALUES ($1, $2, now() - make_interval(secs => $4), $3)
    ON CONFLICT (bucket, subject) DO UPDATE SET count = excluded.count, window_start = excluded.window_start
  `,
      [bucket, userId, count, ageSeconds],
    ),
  );
}

async function budgetSpent(bucket: Budget, userId: string): Promise<number | null> {
  const { rows } = await withPg((db) =>
    db.query<{ count: number }>("SELECT count FROM public.rate_limit_counters WHERE bucket = $1 AND subject = $2", [
      bucket,
      userId,
    ]),
  );
  return rows[0]?.count ?? null;
}

type MembershipSnapshot = {
  status: string | null;
  wraps: number;
  flagged: boolean;
  epoch: number;
  ledgerVersion: string;
  facts: number;
  departed: boolean;
  excluded: boolean;
  activeLinks: number;
  liveClaimTokens: number;
};

async function membershipSnapshot(groupId: string, userId: string): Promise<MembershipSnapshot> {
  const { rows } = await withPg((db) =>
    db.query<MembershipSnapshot>(
      `
    SELECT
      (SELECT status FROM public.group_members WHERE group_id = $1 AND user_id = $2) AS status,
      (SELECT count(*)::int FROM public.keyring_wraps WHERE group_id = $1 AND recipient_id = $2) AS wraps,
      rotation_required_at IS NOT NULL AS flagged,
      current_epoch AS epoch,
      ledger_version::text AS "ledgerVersion",
      (SELECT count(*)::int FROM public.ledger_membership_facts WHERE group_id = $1) AS facts,
      EXISTS (SELECT 1 FROM public.group_member_departures WHERE group_id = $1 AND user_id = $2) AS departed,
      EXISTS (SELECT 1 FROM public.group_member_exclusions WHERE group_id = $1 AND user_id = $2) AS excluded,
      (SELECT count(*)::int FROM public.group_invite_links
       WHERE group_id = $1 AND created_by = $2 AND is_active) AS "activeLinks",
      (SELECT count(*)::int FROM guest_credentials.ledger_claim_tokens t
       JOIN public.ledger_guests g ON g.id = t.guest_id
       WHERE g.group_id = $1 AND t.revoked_at IS NULL) AS "liveClaimTokens"
    FROM public.groups WHERE id = $1
  `,
      [groupId, userId],
    ),
  );
  return rows[0];
}

type RpcFailure = { error: { code: string; message: string } | null };

async function expectP0001(call: PromiseLike<RpcFailure>, message: string): Promise<void> {
  const response = Promise.resolve(call);
  expect(await expectRpcError(response)).toBe(message);
  expect((await response).error?.code).toBe("P0001");
}

const sealed = `\\x${"ab".repeat(120)}`;
// createKeyedGroup leaves every group at epoch 1 and profile revision 1.
const rawLinkArgs = (groupId: string, sealedKeyring: string | null) => ({
  p_group_id: groupId,
  p_expires_at: null,
  p_max_uses: null,
  p_sealed_keyring: sealedKeyring,
  p_profile_preview_ct: `\\x${"cd".repeat(64)}`,
  p_profile_epoch: 1,
  p_profile_revision: 1,
});

describe.skipIf(!isIntegrationTestReady)("keyed membership RPCs", () => {
  describe("create_group", () => {
    it("creates the group with an epoch-1 keyring wrapped for every member", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const groupId = crypto.randomUUID();
      const ack = await rpcOk<{ groupId: string }>(
        authenticateAs(ana),
        "create_group",
        await createGroupArgs(ana, "Viagem", [bruno.id], groupId),
      );

      expect(ack.groupId).toBe(groupId);
      expect(await currentEpoch(groupId)).toBe(1);
      expect(await wrapCount(groupId, ana.id)).toBe(1);
      expect(await wrapCount(groupId, bruno.id)).toBe(1);
    });

    it("refuses wraps that miss a member, repeat a member, or name an outsider", async () => {
      const [ana, bruno, carla] = await createTestUsers(3);
      const owner = await createE2eeActor(ana);
      const brunoKey = (await createE2eeActor(bruno)).publicKey();
      const carlaKey = (await createE2eeActor(carla)).publicKey();
      const groupId = crypto.randomUUID();
      const { proof, wraps } = await owner.prepareKeyring({
        groupId,
        epoch: 1,
        recipients: [owner.publicKey(), brunoKey, carlaKey],
      });
      const forRecipients = (...ids: string[]) => wraps.filter((wrap) => ids.includes(wrap.recipientId));
      const base = await createGroupArgs(ana, "Incompleto", [bruno.id], groupId);
      const create = (sent: unknown) =>
        rpcErrorCode(authenticateAs(ana), "create_group", { ...base, p_wraps: sent, ...epochProofArgs(proof) });

      expect(await create(forRecipients(ana.id))).toBe("incomplete_wraps");
      expect(await create([...forRecipients(ana.id), ...forRecipients(ana.id)])).toBe("incomplete_wraps");
      expect(await create(forRecipients(ana.id, carla.id))).toBe("incomplete_wraps");
    });

    it("refuses an id that already exists", async () => {
      const [ana] = await createTestUsers(1);
      const groupId = await createKeyedGroup({ owner: ana, accepted: [], name: "Primeiro" });
      const code = await rpcErrorCode(
        authenticateAs(ana),
        "create_group",
        await createGroupArgs(ana, "Segundo", [], groupId),
      );
      expect(code).toBe("invalid_argument");
    });

    it("refuses a member without registered keys", async () => {
      const [ana, semChave] = await createTestUsers(2);
      // semChave is added after sealing: createGroupArgs would register its keys.
      const args = await createGroupArgs(ana, "Sem chave", []);
      const code = await rpcErrorCode(authenticateAs(ana), "create_group", {
        ...args,
        p_member_ids: [semChave.id],
      });
      expect(code).toBe("recipient_has_no_keys");
    });
  });

  describe("invite_member", () => {
    it("requires wraps for every epoch for the invitee", async () => {
      const [ana, bruno, carla] = await createTestUsers(3);
      const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno], name: "Rotacionado" });
      await requireGroupRotation(groupId);
      await rotateTo(ana, groupId, [ana, bruno], 2);
      const client = authenticateAs(ana);
      const carlaKey = (await createE2eeActor(carla)).publicKey();
      const wraps = await (await createE2eeActor(ana)).wrapEpochs(groupId, [carlaKey]);

      expect(
        await rpcErrorCode(client, "invite_member", {
          p_group_id: groupId,
          p_user_id: carla.id,
          p_wraps: wraps.filter((wrap) => wrap.epoch === 1),
        }),
      ).toBe("incomplete_wraps");
      expect(
        await rpcErrorCode(client, "invite_member", { p_group_id: groupId, p_user_id: carla.id, p_wraps: null }),
      ).toBe("invalid_argument");

      await rpcOk(client, "invite_member", { p_group_id: groupId, p_user_id: carla.id, p_wraps: wraps });
      expect(await wrapCount(groupId, carla.id)).toBe(2);
    });

    it("refuses wraps addressed to someone other than the invitee", async () => {
      const [ana, bruno, carla] = await createTestUsers(3);
      await createE2eeActor(bruno);
      const carlaKey = (await createE2eeActor(carla)).publicKey();
      const groupId = await createKeyedGroup({ owner: ana, accepted: [], name: "Errado" });
      const code = await rpcErrorCode(authenticateAs(ana), "invite_member", {
        p_group_id: groupId,
        p_user_id: bruno.id,
        p_wraps: await (await createE2eeActor(ana)).wrapEpochs(groupId, [carlaKey]),
      });
      expect(code).toBe("incomplete_wraps");
    });

    it("refuses an invitee without keys", async () => {
      const [ana, semChave] = await createTestUsers(2);
      const groupId = await createKeyedGroup({ owner: ana, accepted: [], name: "Convite sem chave" });
      const code = await rpcErrorCode(authenticateAs(ana), "invite_member", {
        p_group_id: groupId,
        p_user_id: semChave.id,
        p_wraps: [],
      });
      expect(code).toBe("recipient_has_no_keys");
    });

    it("denies an outsider before looking at the wraps", async () => {
      const [ana, outsider, bruno] = await createTestUsers(3);
      await createE2eeActor(bruno);
      const groupId = await createKeyedGroup({ owner: ana, accepted: [], name: "Fechado" });
      const code = await rpcErrorCode(authenticateAs(outsider), "invite_member", {
        p_group_id: groupId,
        p_user_id: bruno.id,
        p_wraps: null,
      });
      expect(code).toBe("not_a_member");
    });
  });

  describe("get_or_create_dm", () => {
    it("creates a DM with an epoch-1 keyring and returns the existing one afterwards", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const groupId = crypto.randomUUID();
      const first = await rpcOk<{ groupId: string; created: boolean }>(
        authenticateAs(ana),
        "get_or_create_dm",
        await dmArgs(ana, bruno.id, groupId),
      );
      expect(first).toMatchObject({ groupId, created: true });
      expect(await currentEpoch(groupId)).toBe(1);

      const second = await rpcOk<{ groupId: string; created: boolean }>(
        authenticateAs(bruno),
        "get_or_create_dm",
        await dmArgs(bruno, ana.id),
      );
      expect(second).toMatchObject({ groupId, created: false });
      expect(await wrapCount(groupId, ana.id)).toBe(1);
    });

    it("refuses to create a DM without the other person's wrap", async () => {
      const [ana, bruno] = await createTestUsers(2);
      await createE2eeActor(bruno);
      const owner = await createE2eeActor(ana);
      const groupId = crypto.randomUUID();
      const { proof, wraps } = await owner.prepareKeyring({ groupId, epoch: 1, recipients: [owner.publicKey()] });
      const code = await rpcErrorCode(authenticateAs(ana), "get_or_create_dm", {
        p_user_id: bruno.id,
        p_group_id: groupId,
        p_wraps: wraps,
        ...epochProofArgs(proof),
      });
      expect(code).toBe("incomplete_wraps");
    });

    it("opens an existing DM without wraps and asks for a keyring to create one", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const client = authenticateAs(ana);
      const groupId = crypto.randomUUID();
      const dm = await dmArgs(ana, bruno.id, groupId);

      expect(await rpcErrorCode(client, "get_or_create_dm", { ...dm, p_group_id: null, p_wraps: null })).toBe(
        "keyring_required",
      );
      await rpcOk(client, "get_or_create_dm", dm);
      const opened = await rpcOk<{ groupId: string; created: boolean }>(authenticateAs(bruno), "get_or_create_dm", {
        p_user_id: ana.id,
        p_group_id: null,
        p_wraps: null,
        p_commitment: null,
        p_signature: null,
        p_creator_generation: null,
      });
      expect(opened).toMatchObject({ groupId, created: false });
    });
  });

  describe("invite links", () => {
    it("stores the link-sealed keyring and hands it to anyone holding the token", async () => {
      const [ana] = await createTestUsers(1);
      const groupId = await createKeyedGroup({ owner: ana, accepted: [], name: "Com link" });
      const link = await rpcOk<{ token: string }>(
        authenticateAs(ana),
        "create_invite_link",
        rawLinkArgs(groupId, sealed),
      );
      const preview = await rpcOk<Record<string, unknown>>(anonClient(), "preview_invite_link", {
        p_token: link.token,
        p_preview_version: 1,
      });
      expect(preview).toMatchObject({ valid: true, groupId, currentEpoch: 1, sealedKeyring: sealed });
    });

    it("requires a sealed keyring on every committed link", async () => {
      const [ana] = await createTestUsers(1);
      const keyed = await createKeyedGroup({ owner: ana, accepted: [], name: "Com chaveiro" });

      expect(await rpcErrorCode(authenticateAs(ana), "create_invite_link", rawLinkArgs(keyed, null))).toBe(
        "invalid_argument",
      );
    });

    it("hides the group and the blob once the link is replaced", async () => {
      const [ana] = await createTestUsers(1);
      const groupId = await createKeyedGroup({ owner: ana, accepted: [], name: "Link trocado" });
      const client = authenticateAs(ana);
      const first = await rpcOk<{ token: string }>(client, "create_invite_link", rawLinkArgs(groupId, sealed));
      await rpcOk(client, "create_invite_link", rawLinkArgs(groupId, sealed));
      const preview = await rpcOk<Record<string, unknown>>(anonClient(), "preview_invite_link", {
        p_token: first.token,
        p_preview_version: 1,
      });
      expect(preview).toEqual({
        memberCount: null,
        creatorName: null,
        valid: false,
        groupId: null,
        currentEpoch: null,
        sealedKeyring: null,
        profilePreview: null,
      });
    });

    it("denies an outsider", async () => {
      const [ana, outsider] = await createTestUsers(2);
      const groupId = await createKeyedGroup({ owner: ana, accepted: [], name: "Fechado" });
      expect(await rpcErrorCode(authenticateAs(outsider), "create_invite_link", rawLinkArgs(groupId, sealed))).toBe(
        "not_a_member",
      );
    });

    it("refuses a new link while the group waits for a new epoch", async () => {
      const [ana] = await createTestUsers(1);
      const groupId = await createKeyedGroup({ owner: ana, accepted: [], name: "Girando" });
      await withPg((db) => db.query("update public.groups set rotation_required_at = now() where id = $1", [groupId]));
      expect(await rpcErrorCode(authenticateAs(ana), "create_invite_link", rawLinkArgs(groupId, sealed))).toBe(
        "epoch_rotation_required",
      );
    });
  });

  describe("departures", () => {
    it("flag rotation and broadcast keyring when a member leaves or is removed", async () => {
      const [ana, bruno, carla, dora] = await createTestUsers(4);
      const groupId = await createKeyedGroup({
        owner: ana,
        accepted: [bruno, carla],
        invited: [dora],
        name: "Saídas",
      });
      const groupBefore = await keyringBroadcasts(`group:${groupId}`);
      const inviteeBefore = await keyringBroadcasts(`user:${dora.id}`);

      await rpcOk(authenticateAs(bruno), "leave_group", { p_group_id: groupId });
      expect(await rotationRequiredAt(groupId)).not.toBeNull();
      expect(await wrapCount(groupId, bruno.id)).toBe(0);
      expect(await wrapCount(groupId, ana.id)).toBe(1);
      expect(await keyringBroadcasts(`group:${groupId}`)).toBeGreaterThan(groupBefore);
      expect(await keyringBroadcasts(`user:${dora.id}`)).toBeGreaterThan(inviteeBefore);

      await rotateTo(ana, groupId, [ana, carla, dora], 2);
      expect(await rotationRequiredAt(groupId)).toBeNull();

      await rpcOk(authenticateAs(ana), "remove_member", { p_group_id: groupId, p_user_id: carla.id });
      expect(await rotationRequiredAt(groupId)).not.toBeNull();
      expect(await wrapCount(groupId, carla.id)).toBe(0);
      expect(await wrapCount(groupId, dora.id)).toBe(2);
    });

    it("flag rotation when an invitee declines", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const groupId = await createKeyedGroup({ owner: ana, accepted: [], invited: [bruno], name: "Recusa" });
      await rpcOk(authenticateAs(bruno), "decline_invitation", { p_group_id: groupId });
      expect(await rotationRequiredAt(groupId)).not.toBeNull();
    });

    it("flag a group even when only invitees remain, so the first to accept rotates", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const groupId = await createKeyedGroup({ owner: ana, accepted: [], invited: [bruno], name: "Só convite" });
      await rpcOk(authenticateAs(ana), "leave_group", { p_group_id: groupId });
      expect(await rotationRequiredAt(groupId)).not.toBeNull();
    });

    it("flag a group whose invitation a block drops", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const groupId = await createKeyedGroup({ owner: ana, accepted: [], invited: [bruno], name: "Bloqueio" });
      const groupBefore = await keyringBroadcasts(`group:${groupId}`);

      await rpcOk(authenticateAs(bruno), "block_user", { p_user_id: ana.id });

      expect(await rotationRequiredAt(groupId)).not.toBeNull();
      expect(await wrapCount(groupId, bruno.id)).toBe(0);
      expect(await keyringBroadcasts(`group:${groupId}`)).toBeGreaterThan(groupBefore);
    });
  });

  describe("departure budget", () => {
    it("allows the last charge and atomically refuses the next leave", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const [first, second] = await Promise.all([
        createKeyedGroup({ owner: ana, accepted: [bruno] }),
        createKeyedGroup({ owner: ana, accepted: [bruno] }),
        seedBudget("keyring.departure", bruno.id, 11),
      ]);
      const client = authenticateAs(bruno);
      const { args } = await inviteLinkArgs(await createE2eeActor(bruno), second);
      await rpcOk(client, "create_invite_link", args);
      const before = await membershipSnapshot(second, bruno.id);
      expect(before).toMatchObject({ status: "accepted", wraps: 1, flagged: false, activeLinks: 1 });

      await rpcOk(client, "leave_group", { p_group_id: first });
      const [spent, flag] = await Promise.all([budgetSpent("keyring.departure", bruno.id), rotationRequiredAt(first)]);
      expect(spent).toBe(12);
      expect(flag).not.toBeNull();

      await expectP0001(client.rpc("leave_group", { p_group_id: second }), "departure_rate_limited");
      const [after, stillSpent] = await Promise.all([
        membershipSnapshot(second, bruno.id),
        budgetSpent("keyring.departure", bruno.id),
      ]);
      expect(after).toEqual(before);
      expect(stillSpent).toBe(12);
    });

    it("charges the creator on remove, never the target", async () => {
      const [saturatedOwner, freshOwner, target] = await createTestUsers(3);
      const [first, second] = await Promise.all([
        createKeyedGroup({ owner: saturatedOwner, accepted: [target] }),
        createKeyedGroup({ owner: freshOwner, accepted: [target] }),
        seedBudget("keyring.departure", saturatedOwner.id, 12),
      ]);
      const before = await membershipSnapshot(first, target.id);
      await expectP0001(
        authenticateAs(saturatedOwner).rpc("remove_member", {
          p_group_id: first,
          p_user_id: target.id,
        }),
        "departure_rate_limited",
      );
      const [unchanged, targetSpent] = await Promise.all([
        membershipSnapshot(first, target.id),
        budgetSpent("keyring.departure", target.id),
      ]);
      expect(unchanged).toEqual(before);
      expect(unchanged).toMatchObject({ status: "accepted", excluded: false, wraps: 1, flagged: false });
      expect(targetSpent).toBeNull();

      await seedBudget("keyring.departure", target.id, 12);
      await rpcOk(authenticateAs(freshOwner), "remove_member", { p_group_id: second, p_user_id: target.id });
      const [ownerSpent, stillSpent, removed] = await Promise.all([
        budgetSpent("keyring.departure", freshOwner.id),
        budgetSpent("keyring.departure", target.id),
        membershipSnapshot(second, target.id),
      ]);
      expect([ownerSpent, stillSpent]).toEqual([1, 12]);
      expect(removed).toMatchObject({ status: null, excluded: true, wraps: 0, flagged: true });
    });

    it("shares one actor's budget across groups and actions without charging other actors", async () => {
      const [actor, otherOwner, target, otherTarget, otherMember] = await createTestUsers(5);
      const [first, second, third] = await Promise.all([
        createKeyedGroup({ owner: otherOwner, accepted: [actor] }),
        createKeyedGroup({ owner: actor, accepted: [target] }),
        createKeyedGroup({ owner: actor, accepted: [otherTarget, otherMember] }),
        seedBudget("keyring.departure", actor.id, 10),
      ]);
      const client = authenticateAs(actor);
      await rpcOk(client, "leave_group", { p_group_id: first });
      expect(await budgetSpent("keyring.departure", actor.id)).toBe(11);
      await rpcOk(client, "remove_member", { p_group_id: second, p_user_id: target.id });
      expect(await budgetSpent("keyring.departure", actor.id)).toBe(12);
      await expectP0001(
        client.rpc("remove_member", { p_group_id: third, p_user_id: otherTarget.id }),
        "departure_rate_limited",
      );

      await rpcOk(authenticateAs(otherMember), "leave_group", { p_group_id: third });
      const [spent, otherSpent] = await Promise.all([
        budgetSpent("keyring.departure", actor.id),
        budgetSpent("keyring.departure", otherMember.id),
      ]);
      expect([spent, otherSpent]).toEqual([12, 1]);
    });

    it("allows departure from an already-flagged group without charging", async () => {
      const [ana, bruno, carla] = await createTestUsers(3);
      const [groupId] = await Promise.all([
        createKeyedGroup({ owner: ana, accepted: [bruno, carla] }),
        seedBudget("keyring.departure", carla.id, 12),
      ]);
      await rpcOk(authenticateAs(bruno), "leave_group", { p_group_id: groupId });
      expect(await rotationRequiredAt(groupId)).not.toBeNull();

      await rpcOk(authenticateAs(carla), "leave_group", { p_group_id: groupId });
      expect(await budgetSpent("keyring.departure", carla.id)).toBe(12);
    });

    it("starts a new 24-hour departure window when the old one expires", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const [groupId] = await Promise.all([
        createKeyedGroup({ owner: ana, accepted: [bruno] }),
        seedBudget("keyring.departure", bruno.id, 12, 86401),
      ]);
      await rpcOk(authenticateAs(bruno), "leave_group", { p_group_id: groupId });
      expect(await budgetSpent("keyring.departure", bruno.id)).toBe(1);
    });

    it("returns existing departure errors before checking the budget", async () => {
      const [ana, bruno, carla] = await createTestUsers(3);
      const owner: SupabaseClient = authenticateAs(ana);
      const member = authenticateAs(bruno);
      const [groupId, outsiderGroup, dm] = await Promise.all([
        createKeyedGroup({ owner: ana, accepted: [bruno] }),
        createKeyedGroup({ owner: carla, accepted: [] }),
        dmArgs(ana, bruno.id).then((args) => rpcOk<{ groupId: string }>(owner, "get_or_create_dm", args)),
        seedBudget("keyring.departure", ana.id, 12),
        seedBudget("keyring.decline", ana.id, 12),
        seedBudget("keyring.departure", bruno.id, 12),
        seedBudget("keyring.decline", bruno.id, 12),
      ]);
      const unknownGroup = crypto.randomUUID();
      await Promise.all([
        expectP0001(owner.rpc("leave_group", { p_group_id: outsiderGroup }), "not_a_member"),
        expectP0001(member.rpc("remove_member", { p_group_id: groupId, p_user_id: ana.id }), "not_creator"),
        expectP0001(owner.rpc("remove_member", { p_group_id: groupId, p_user_id: ana.id }), "invalid_argument"),
        expectP0001(owner.rpc("remove_member", { p_group_id: groupId, p_user_id: carla.id }), "not_a_member"),
        expectP0001(owner.rpc("leave_group", { p_group_id: dm.groupId }), "cannot_leave_dm"),
        expectP0001(owner.rpc("remove_member", { p_group_id: dm.groupId, p_user_id: bruno.id }), "cannot_leave_dm"),
        expectP0001(owner.rpc("leave_group", { p_group_id: null }), "invalid_argument"),
        expectP0001(owner.rpc("remove_member", { p_group_id: null, p_user_id: bruno.id }), "invalid_argument"),
        expectP0001(owner.rpc("remove_member", { p_group_id: groupId, p_user_id: null }), "invalid_argument"),
        expectP0001(owner.rpc("leave_group", { p_group_id: unknownGroup }), "group_not_found"),
        expectP0001(owner.rpc("remove_member", { p_group_id: unknownGroup, p_user_id: bruno.id }), "group_not_found"),
      ]);
      expect(
        await Promise.all([
          budgetSpent("keyring.departure", ana.id),
          budgetSpent("keyring.decline", ana.id),
          budgetSpent("keyring.departure", bruno.id),
          budgetSpent("keyring.decline", bruno.id),
        ]),
      ).toEqual([12, 12, 12, 12]);
    });

    it("still lets a user at the departure limit decline and block", async () => {
      const [ana, dora] = await createTestUsers(2);
      const [declined, dropped, joined] = await Promise.all([
        createKeyedGroup({ owner: ana, accepted: [], invited: [dora] }),
        createKeyedGroup({ owner: ana, accepted: [], invited: [dora] }),
        createKeyedGroup({ owner: ana, accepted: [dora] }),
        seedBudget("keyring.departure", dora.id, 12),
      ]);
      const client = authenticateAs(dora);
      await rpcOk(client, "decline_invitation", { p_group_id: declined });
      await rpcOk(client, "block_user", { p_user_id: ana.id });
      const [declinedFlag, droppedInvitation, departure, decline] = await Promise.all([
        rotationRequiredAt(declined),
        membershipSnapshot(dropped, dora.id),
        budgetSpent("keyring.departure", dora.id),
        budgetSpent("keyring.decline", dora.id),
      ]);
      expect(declinedFlag).not.toBeNull();
      expect(droppedInvitation).toMatchObject({ status: null, wraps: 0, flagged: true });
      expect([departure, decline]).toEqual([12, 2]);
      await expectP0001(client.rpc("leave_group", { p_group_id: joined }), "departure_rate_limited");
    });

    it("serializes two concurrent departures racing for the last slot", async () => {
      const databaseUrl = process.env.SUPABASE_DB_URL;
      if (!databaseUrl) throw new Error("SUPABASE_DB_URL is required for contention tests");
      const [ana, bruno] = await createTestUsers(2);
      const [first, second] = await Promise.all([
        createKeyedGroup({ owner: ana, accepted: [bruno] }),
        createKeyedGroup({ owner: ana, accepted: [bruno] }),
        seedBudget("keyring.departure", bruno.id, 11),
      ]);
      const groups = [first, second];
      const before = await Promise.all(groups.map((group) => membershipSnapshot(group, bruno.id)));
      const client = authenticateAs(bruno);
      const leave = async (group: string) => {
        const response = await client.rpc("leave_group", { p_group_id: group });
        if (response.error) {
          await expectP0001(Promise.resolve(response), "departure_rate_limited");
          throw response.error;
        }
      };

      const { result, contention } = await forceLockContentionRace(
        databaseUrl,
        {
          lockSql:
            "select 1 from public.rate_limit_counters where bucket = 'keyring.departure' and subject = $1 for update",
          lockParams: [bruno.id],
          queryContains: ["leave_group"],
          expectedRacers: 2,
        },
        () => Promise.allSettled(groups.map(leave)),
      );

      expect(contention.observed).toBe(true);
      expect(result.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
      const loser = result.findIndex(({ status }) => status === "rejected");
      expect(result[loser]).toMatchObject({
        status: "rejected",
        reason: { code: "P0001", message: "departure_rate_limited" },
      });
      const [spent, unchanged, winner] = await Promise.all([
        budgetSpent("keyring.departure", bruno.id),
        membershipSnapshot(groups[loser], bruno.id),
        membershipSnapshot(groups[1 - loser], bruno.id),
      ]);
      expect(spent).toBe(12);
      expect(unchanged).toEqual(before[loser]);
      expect(winner).toMatchObject({ status: null, flagged: true });
    });
  });

  describe("decline budget", () => {
    it("atomically refuses a saturated decline but still allows a leave", async () => {
      const [ana, dora] = await createTestUsers(2);
      const [invited, joined] = await Promise.all([
        createKeyedGroup({ owner: ana, accepted: [], invited: [dora] }),
        createKeyedGroup({ owner: ana, accepted: [dora] }),
        seedBudget("keyring.decline", dora.id, 12),
      ]);
      const client = authenticateAs(dora);
      const before = await membershipSnapshot(invited, dora.id);
      expect(before).toMatchObject({ status: "invited", wraps: 1, flagged: false, departed: false });
      await expectP0001(client.rpc("decline_invitation", { p_group_id: invited }), "decline_rate_limited");
      expect(await membershipSnapshot(invited, dora.id)).toEqual(before);

      await rpcOk(client, "leave_group", { p_group_id: joined });
      expect(
        await Promise.all([budgetSpent("keyring.departure", dora.id), budgetSpent("keyring.decline", dora.id)]),
      ).toEqual([1, 12]);
    });

    it("allows the last decline and doesn't charge declines of an already-flagged group", async () => {
      const [ana, dora, eva] = await createTestUsers(3);
      const [groupId] = await Promise.all([
        createKeyedGroup({ owner: ana, accepted: [], invited: [dora, eva] }),
        seedBudget("keyring.decline", dora.id, 11),
        seedBudget("keyring.decline", eva.id, 12),
      ]);
      await rpcOk(authenticateAs(dora), "decline_invitation", { p_group_id: groupId });
      const [spent, flagged] = await Promise.all([
        budgetSpent("keyring.decline", dora.id),
        rotationRequiredAt(groupId),
      ]);
      expect(spent).toBe(12);
      expect(flagged).not.toBeNull();

      await rpcOk(authenticateAs(eva), "decline_invitation", { p_group_id: groupId });
      expect(await budgetSpent("keyring.decline", eva.id)).toBe(12);
    });

    it("blocks even when the decline budget can't cover every invitation drop", async () => {
      const [ana, bruno, eva] = await createTestUsers(3);
      const groupIds = await Promise.all([
        createKeyedGroup({ owner: ana, accepted: [], invited: [bruno] }),
        createKeyedGroup({ owner: ana, accepted: [], invited: [bruno] }),
      ]);
      const [first, second] = groupIds.sort();
      await Promise.all([
        inviteArgs(ana, second, eva.id).then((args) => rpcOk(authenticateAs(ana), "invite_member", args)),
        seedBudget("keyring.decline", bruno.id, 11),
      ]);
      const retained = await membershipSnapshot(second, bruno.id);
      const client = authenticateAs(bruno);
      const blocks = await rpcOk<{ id: string }[]>(client, "block_user", { p_user_id: ana.id });
      expect(blocks.map(({ id }) => id)).toContain(ana.id);
      const [dropped, unchanged, decline, departure] = await Promise.all([
        membershipSnapshot(first, bruno.id),
        membershipSnapshot(second, bruno.id),
        budgetSpent("keyring.decline", bruno.id),
        budgetSpent("keyring.departure", bruno.id),
      ]);
      expect(dropped).toMatchObject({ status: null, wraps: 0, flagged: true });
      expect(unchanged).toEqual(retained);
      expect(unchanged).toMatchObject({ status: "invited", wraps: 1, flagged: false });
      // Unlike a rejected decline, a successful block commits the limiter's overflow sentinel.
      expect([decline, departure]).toEqual([13, null]);

      await expectP0001(client.rpc("accept_invitation", { p_group_id: second }), "member_excluded");
      await rpcOk(authenticateAs(eva), "accept_invitation", { p_group_id: second });
    });

    it("does not charge a block that drops no invitations, including an invitee routed into an expense", async () => {
      const [ana, bruno, outsider] = await createTestUsers(3);
      const client = authenticateAs(bruno);
      const [groupId, owner] = await Promise.all([
        createKeyedGroup({ owner: ana, accepted: [], invited: [bruno] }),
        createE2eeActor(ana),
        rpcOk(client, "block_user", { p_user_id: outsider.id }),
      ]);
      expect(await budgetSpent("keyring.decline", bruno.id)).toBeNull();
      await owner.createExpense(lunchExpense(groupId, [ana.id, bruno.id]));
      const before = await membershipSnapshot(groupId, bruno.id);

      await rpcOk(client, "block_user", { p_user_id: ana.id });
      const [after, spent] = await Promise.all([
        membershipSnapshot(groupId, bruno.id),
        budgetSpent("keyring.decline", bruno.id),
      ]);
      expect(after).toEqual(before);
      expect(after).toMatchObject({ status: "invited", wraps: 1, flagged: false });
      expect(spent).toBeNull();
    });

    it("returns existing decline errors before checking the budget", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const [joined, excluded] = await Promise.all([
        createKeyedGroup({ owner: ana, accepted: [bruno] }),
        createKeyedGroup({ owner: ana, accepted: [bruno] }),
        seedBudget("keyring.decline", bruno.id, 12),
      ]);
      await rpcOk(authenticateAs(ana), "remove_member", { p_group_id: excluded, p_user_id: bruno.id });
      await rotateTo(ana, excluded, [ana], 2);
      const client: SupabaseClient = authenticateAs(bruno);
      await Promise.all([
        expectP0001(client.rpc("decline_invitation", { p_group_id: joined }), "not_invited"),
        expectP0001(client.rpc("decline_invitation", { p_group_id: excluded }), "member_excluded"),
        expectP0001(client.rpc("decline_invitation", { p_group_id: null }), "invalid_argument"),
        expectP0001(client.rpc("decline_invitation", { p_group_id: crypto.randomUUID() }), "group_not_found"),
      ]);
      expect(await budgetSpent("keyring.decline", bruno.id)).toBe(12);
    });
  });

  describe("keyring refusals", () => {
    it("refuse null wraps and a null sealed keyring on a keyringed group", async () => {
      const [ana, bruno] = await createTestUsers(2);
      await createE2eeActor(bruno);
      const keyed = await createKeyedGroup({ owner: ana, accepted: [], name: "Com chaveiro" });
      const client = authenticateAs(ana);

      expect(
        await rpcErrorCode(client, "invite_member", { p_group_id: keyed, p_user_id: bruno.id, p_wraps: null }),
      ).toBe("invalid_argument");
      expect(await rpcErrorCode(client, "create_invite_link", rawLinkArgs(keyed, null))).toBe("invalid_argument");
    });

    it("turn away a link joiner without keys from a keyringed group", async () => {
      const [ana, bruno, carla] = await createTestUsers(3);
      const keyed = await createKeyedGroup({ owner: ana, accepted: [], name: "Com chaveiro" });
      const keyedLink = await rpcOk<{ token: string }>(
        authenticateAs(ana),
        "create_invite_link",
        rawLinkArgs(keyed, sealed),
      );

      expect(await rpcErrorCode(authenticateAs(bruno), "join_via_link", { p_token: keyedLink.token })).toBe(
        "no_account_keys",
      );

      await createE2eeActor(carla);
      await rpcOk(authenticateAs(carla), "join_via_link", { p_token: keyedLink.token });
      const uses = await withPg((db) =>
        db.query<{ use_count: number }>("select use_count from public.group_invite_links where token = $1", [
          keyedLink.token,
        ]),
      );
      expect(uses.rows[0].use_count).toBe(1);
    });
  });
});
