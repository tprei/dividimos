import { beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { Client } from "pg";
import type { GuestClaimPreview } from "@/lib/e2ee/claim-preview";
import { decodeInviteLink } from "@/lib/ledger/decode";
import type { Database } from "@/types/database";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { prepareActorClaim } from "@/test/e2ee-actor-claim";
import { createKeyedGroup, lunchExpense, lunchExpenseWithGuest, payment } from "@/test/e2ee-actor-fixtures";
import { adminClient, isIntegrationTestReady } from "@/test/integration-setup";
import {
  authenticateAs,
  createE2eeActor,
  createExpense,
  createTestUser,
  createGroupWithMembers,
  createTestUsers,
  expectRpcError,
  linkArgs,
  rpcDecoded,
  signInSecondSession,
  withPg,
} from "@/test/integration-helpers";

type RpcResult<T> = { data: T | null; error: { message: string; details: string | null } | null };

async function rpcOk<T>(
  client: SupabaseClient,
  fn: string,
  args: Record<string, unknown>,
): Promise<T> {
  const { data, error } = (await client.rpc(fn, args)) as RpcResult<T>;
  if (error) {
    throw new Error(`${fn} failed: ${error.message}`);
  }
  return data as T;
}

function serviceClient(): SupabaseClient {
  if (!adminClient) throw new Error("service role key missing");
  return adminClient;
}

async function deleteUser(userId: string): Promise<{ userId: string; deletedAt: string }> {
  return rpcOk(serviceClient(), "delete_account", { p_user_id: userId });
}

function hex(bytes: number): string {
  return `\\x${Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString("hex")}`;
}

/** Every stored ledger fact and public key the erasure must leave byte for byte. */
async function signedHistory(groupIds: readonly string[], userId: string) {
  return withPg(async (pg) => {
    const rows = async (sql: string, args: unknown[]) => (await pg.query(sql, args)).rows;
    return {
      expenses: await rows("select to_jsonb(e) as row from ledger_expenses e where group_id = any($1) order by id", [groupIds]),
      versions: await rows(
        "select to_jsonb(v) as row from ledger_expense_versions v where group_id = any($1) order by group_id, seq", [groupIds]),
      settlements: await rows(
        "select to_jsonb(s) as row from ledger_settlements s where group_id = any($1) order by group_id, seq", [groupIds]),
      guests: await rows("select to_jsonb(g) as row from ledger_guests g where group_id = any($1) order by id", [groupIds]),
      keys: await rows("select to_jsonb(k) as row from account_keys k where user_id = $1 order by generation", [userId]),
    };
  });
}

async function profileOf(userId: string) {
  return withPg(async (pg) => {
    const result = await pg.query<Record<string, unknown>>(
      "select * from users where id = $1",
      [userId],
    );
    return result.rows[0] ?? null;
  });
}

async function departures(groupId: string, userId: string): Promise<number> {
  return withPg(async (pg) => {
    const result = await pg.query(
      "select 1 from ledger_membership_facts where group_id = $1 and user_id = $2 and change = 'departed'",
      [groupId, userId],
    );
    return result.rowCount ?? 0;
  });
}

const guestPreview: GuestClaimPreview = { v: 1, displayName: "Convidada", expenseTitle: "Almoço", shareCents: 800 };

describe.skipIf(!isIntegrationTestReady)("delete_account RPC", () => {
  let service: SupabaseClient;

  beforeAll(async () => {
    service = serviceClient();
  });

  it("erases an account that still owes and leaves every peer's signed history and fold unchanged", async () => {
    const [ana, leaver, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [leaver, carla], name: "Grupo com saldo" });
    const [owner, debtor, peer] = await Promise.all([ana, leaver, carla].map(createE2eeActor));
    await owner.createExpense(lunchExpense(groupId, [ana.id, leaver.id]));
    await debtor.createExpense(lunchExpense(groupId, [carla.id, leaver.id]));
    await debtor.recordSettlement(payment({ groupId, fromId: leaver.id, toUserId: ana.id, amountCents: 300 }));
    const message = await rpcOk<{ id: string }>(authenticateAs(leaver), "send_message", {
      p_client_id: crypto.randomUUID(),
      p_group_id: groupId,
      p_content: "mensagem do leaver",
    });
    const before = await expectActorsAgree([owner, debtor, peer], groupId);
    expect(before.balances).toContainEqual({ kind: "user", participantId: leaver.id, netCents: -1300 });
    const history = await signedHistory([groupId], leaver.id);
    expect(history.keys).toHaveLength(1);
    const pending = await withPg((pg) => pg.query(
      "select 1 from group_events where actor_id = $1 and notified_at is null", [leaver.id]));
    expect(pending.rowCount).toBeGreaterThan(0);

    const result = await deleteUser(leaver.id);
    expect(result.userId).toBe(leaver.id);
    expect(result.deletedAt).not.toBeNull();

    expect(await signedHistory([groupId], leaver.id)).toEqual(history);
    expect(await departures(groupId, leaver.id)).toBe(1);
    expect(await expectActorsAgree([owner, peer], groupId)).toEqual(before);
    await signInSecondSession(carla);
    const freshPeer = await createE2eeActor(carla);
    expect(freshPeer).not.toBe(peer);
    expect(await expectActorsAgree([freshPeer, owner], groupId)).toEqual(before);

    const profile = await profileOf(leaver.id);
    expect(profile).toMatchObject({
      name: "Conta excluída", email: "", avatar_url: null, pix_ct: null, pix_key_type: null, pix_key_hint: null,
      pix_key_encrypted: null, onboarded: false,
    });
    expect(profile?.deleted_at).not.toBeNull();
    expect(String(profile?.handle)).toMatch(/^deleted_[0-9a-f]{22}$/);
    const after = await withPg(async (pg) => ({
      members: (await pg.query("select 1 from group_members where user_id = $1", [leaver.id])).rowCount,
      pending: (await pg.query("select 1 from group_events where actor_id = $1 and notified_at is null", [leaver.id])).rowCount,
      message: (await pg.query<{ content: string | null; erased_at: string | null }>(
        "select content, erased_at from chat_messages where id = $1", [message.id])).rows[0],
      rotation: (await pg.query<{ flagged: boolean }>(
        "select rotation_required_at is not null as flagged from groups where id = $1", [groupId])).rows[0]?.flagged,
    }));
    expect(after).toMatchObject({ members: 0, pending: 0, rotation: true, message: { content: null } });
    expect(after.message?.erased_at).not.toBeNull();
    expect(await expectRpcError(debtor.client.rpc("get_ledger_since", { p_group_id: groupId, p_after_seq: 0 })))
      .toBe("account_deleted");
  });

  it("revokes private key material, Pix and the credentials the account issued, keeping its public keys", async () => {
    const [ana, leaver] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [leaver], name: "Grupo das chaves" });
    const [owner, issuer] = await Promise.all([createE2eeActor(ana), createE2eeActor(leaver)]);
    const client = authenticateAs(leaver);
    const guestId = crypto.randomUUID();
    await issuer.createExpense(lunchExpenseWithGuest({ groupId, guestId, payerId: leaver.id }));
    const claim = await (await prepareActorClaim(issuer, { groupId, guestId, versionNo: 1, epoch: 1, preview: guestPreview })).send();
    const { args: link } = await linkArgs(leaver, groupId);
    await rpcDecoded(client, "create_invite_link", link, decodeInviteLink);
    const ownCt = hex(64);
    expect((await client.rpc("put_my_pix", { p_ct: ownCt })).error).toBeNull();
    expect((await client.rpc("put_group_pix", { p_group_id: groupId, p_epoch: 1, p_ct: hex(64), p_own_ct: ownCt })).error).toBeNull();
    await rpcOk(client, "store_account_key_backup", {
      p_generation: issuer.publicKey().generation, p_credential_id_digest: hex(32), p_sealed_bundle: hex(512),
    });
    await rpcOk(client, "create_device_approval_request", { p_device_label: "Outro aparelho", p_commitment: hex(32) });
    const keys = (await signedHistory([groupId], leaver.id)).keys;

    const material = (userId: string) => withPg(async (pg) => {
      const count = async (sql: string) => (await pg.query(sql, [userId])).rowCount;
      return {
        wraps: await count("select 1 from keyring_wraps where recipient_id = $1"),
        devices: await count("select 1 from account_devices where user_id = $1"),
        backups: await count("select 1 from account_key_backups where user_id = $1"),
        approvals: await count("select 1 from device_approval_requests where user_id = $1"),
        ownPix: await count("select 1 from users where id = $1 and pix_ct is not null"),
        groupPix: await count("select 1 from group_member_pix where user_id = $1"),
        liveClaims: await count(
          "select 1 from guest_credentials.ledger_claim_tokens where created_by = $1 and (revoked_at is null or sealed_keyring is not null)"),
        liveLinks: await count(
          "select 1 from group_invite_links where created_by = $1 and (is_active or sealed_keyring is not null)"),
      };
    });
    expect(await material(leaver.id)).toEqual({
      wraps: 1, devices: 1, backups: 1, approvals: 1, ownPix: 1, groupPix: 1, liveClaims: 1, liveLinks: 1,
    });

    await deleteUser(leaver.id);

    expect(await material(leaver.id)).toEqual({
      wraps: 0, devices: 0, backups: 0, approvals: 0, ownPix: 0, groupPix: 0, liveClaims: 0, liveLinks: 0,
    });
    expect((await signedHistory([groupId], leaver.id)).keys).toEqual(keys);
    const { data: resolved } = await createClient<Database>(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { auth: { persistSession: false, autoRefreshToken: false } },
    ).rpc("resolve_ledger_guest_claim", { p_token: claim.token });
    expect(resolved).toEqual({ status: "not_found" });
    await expectActorsAgree([owner], groupId);
  });

  it("locks groups the account reaches only through routed expenses, payments or a claimed guest", async () => {
    const [ana, leaver] = await createTestUsers(2);
    const [byExpense, byPayment, byGuest] = await Promise.all([
      createKeyedGroup({ owner: ana, accepted: [leaver], name: "Só pela despesa" }),
      createKeyedGroup({ owner: ana, accepted: [leaver], name: "Só pelo pagamento" }),
      createKeyedGroup({ owner: ana, accepted: [], name: "Só pelo convidado" }),
    ]);
    const [owner, debtor] = await Promise.all([createE2eeActor(ana), createE2eeActor(leaver)]);
    await owner.createExpense(lunchExpense(byExpense, [ana.id, leaver.id]));
    await debtor.recordSettlement({
      ...payment({ groupId: byPayment, fromId: leaver.id, toUserId: ana.id, amountCents: 500 }), allowOverpay: true,
    });
    const guestId = crypto.randomUUID();
    await owner.createExpense(lunchExpenseWithGuest({ groupId: byGuest, guestId, payerId: ana.id }));
    await debtor.claimGuest(
      await (await prepareActorClaim(owner, { groupId: byGuest, guestId, versionNo: 1, epoch: 1, preview: guestPreview })).send(),
    );
    const routed = [byExpense, byPayment, byGuest];
    await withPg(async (pg) => {
      await pg.query("delete from group_members where group_id = any($1) and user_id = $2", [routed, leaver.id]);
      await pg.query(
        "delete from group_events where group_id = any($1) and (actor_id = $2 or subject_user_id = $2)", [routed, leaver.id]);
    });
    const history = await signedHistory(routed, leaver.id);

    for (const groupId of routed) {
      const writer = new Client({ connectionString: process.env.SUPABASE_DB_URL });
      const deleter = new Client({ connectionString: process.env.SUPABASE_DB_URL });
      await Promise.all([writer.connect(), deleter.connect()]);
      try {
        await writer.query("begin");
        await writer.query("select public.lock_group($1)", [groupId]);
        await deleter.query("set lock_timeout = '1s'");
        await expect(deleter.query("select public.delete_account($1)", [leaver.id]))
          .rejects.toThrow(/lock timeout|canceling statement/);
        await writer.query("rollback");
      } finally {
        await Promise.all([writer.end(), deleter.end()]);
      }
    }

    await deleteUser(leaver.id);
    expect(await signedHistory(routed, leaver.id)).toEqual(history);
  });

  it("replaces a claimed guest's typed name in every bill version, including ones before the claim", async () => {
    const [leaver, other] = await createTestUsers(2);
    const groupId = await createGroupWithMembers(other, [leaver], "Grupo do convidado");
    const otherClient = authenticateAs(other);
    const expense = await createExpense(other, {
      groupId,
      totalCents: 1000,
      payload: {
        items: [],
        participants: [
          { kind: "user", userId: other.id },
          { kind: "guest", displayName: "Nome Real do Leaver" },
        ],
        shares: [500, 500],
        payers: [{ participantIndex: 0, amountCents: 1000 }],
        itemAssignments: null,
      },
    });
    const view = await rpcOk<{ participants: Array<{ kind: string; guest: { id: string } | null }> }>(
      otherClient,
      "get_expense",
      { p_expense_id: expense.expenseId },
    );
    const guestId = view.participants.find((entry) => entry.kind === "guest")?.guest?.id;
    await rpcOk(otherClient, "edit_expense", {
      p_expense_id: expense.expenseId,
      p_expected_version_no: 1,
      p_occurred_on: "2026-09-27",
      p_title: "Conta editada",
      p_merchant_name: null,
      p_expense_type: "single_amount",
      p_total_cents: 1000,
      p_service_fee_bps: 0,
      p_fixed_fee_cents: 0,
      p_payload: {
        items: [],
        participants: [
          { kind: "user", userId: other.id },
          { kind: "guest", guestId, displayName: "Nome Real do Leaver" },
        ],
        shares: [500, 500],
        payers: [{ participantIndex: 0, amountCents: 1000 }],
        itemAssignments: null,
      },
    });
    const token = await rpcOk<{ token: string }>(otherClient, "create_guest_claim_token", {
      p_guest_id: guestId,
    });
    await rpcOk(authenticateAs(leaver), "claim_guest", { p_token: token.token });
    await rpcOk(authenticateAs(leaver), "record_settlement", {
      p_operation_id: crypto.randomUUID(),
      p_group_id: groupId,
      p_from_user_id: leaver.id,
      p_to_user_id: other.id,
      p_amount_cents: 500,
    });

    await deleteUser(leaver.id);

    const versions = await withPg(async (pg) => {
      const result = await pg.query<{ version_no: number; payload: { participants: Array<Record<string, unknown>>; shares: number[] } }>(
        "select version_no, payload from expense_versions where expense_id = $1 order by version_no",
        [expense.expenseId],
      );
      return result.rows;
    });
    expect(versions.map((row) => row.version_no)).toEqual([1, 2]);
    for (const row of versions) {
      expect(JSON.stringify(row.payload)).not.toContain("Nome Real do Leaver");
      expect(row.payload.participants[1]).toEqual({ kind: "guest", guestId, displayName: "Conta excluída" });
      expect(row.payload.shares).toEqual([500, 500]);
    }
  });

  it("removes invited and accepted memberships and transfers creator to the earliest accepted survivor", async () => {
    const [creator, survivorA, survivorB, invitedOnly] = await createTestUsers(4);
    const groupId = await createKeyedGroup({ owner: creator, accepted: [survivorA, survivorB], name: "Grupo do creator" });
    const second = await createKeyedGroup({ owner: creator, accepted: [], invited: [invitedOnly], name: "Grupo sem sobrevivente" });

    await withPg(async (pg) => {
      const tied = "2026-09-20T10:00:00Z";
      await pg.query("update group_members set accepted_at = $1 where group_id = $2 and user_id in ($3, $4)", [
        tied,
        groupId,
        survivorA.id,
        survivorB.id,
      ]);
    });

    await deleteUser(creator.id);

    const result = await withPg(async (pg) => {
      const g = await pg.query<{ creator_id: string }>("select creator_id from groups where id = $1", [groupId]);
      const g2 = await pg.query<{ creator_id: string }>("select creator_id from groups where id = $1", [second]);
      const members = await pg.query<{ user_id: string; status: string }>(
        "select user_id, status from group_members where group_id = $1 order by user_id",
        [groupId],
      );
      return { creator: g.rows[0]?.creator_id, secondCreator: g2.rows[0]?.creator_id, members: members.rows };
    });

    const expected = [survivorA.id, survivorB.id].sort()[0];
    expect(result.creator).toBe(expected);
    expect(result.members.map((m) => m.user_id)).toEqual([survivorA.id, survivorB.id].sort());
    expect(result.members.every((m) => m.status === "accepted")).toBe(true);
    expect(result.secondCreator).toBe(creator.id);
  });

  it("releases the old handle and hides the replacement from lookup", async () => {
    const [user] = await createTestUsers(1, { handle: "release_me" });
    await deleteUser(user.id);

    const lookup = await rpcOk<{ user: unknown } | null>(service, "lookup_user_by_handle", {
      p_handle: "release_me",
    });
    expect(lookup).toBeNull();

    const replacement = await withPg(async (pg) => {
      const result = await pg.query<{ handle: string; onboarded: boolean }>(
        "select handle, onboarded from users where id = $1",
        [user.id],
      );
      return result.rows[0];
    });
    expect(replacement?.handle).toMatch(/^deleted_[0-9a-f]{22}$/);
    expect(replacement?.onboarded).toBe(false);

    const newcomer = await createTestUser({ handle: "release_me" });
    expect(newcomer.handle).toBe("release_me");
  });

  it("erases all authored messages but no other sender text", async () => {
    const [leaver, other] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: leaver, accepted: [other], name: "Grupo das mensagens" });
    const mine = await rpcOk<{ id: string }>(authenticateAs(leaver), "send_message", {
      p_client_id: crypto.randomUUID(),
      p_group_id: groupId,
      p_content: "minha mensagem",
    });
    const theirs = await rpcOk<{ id: string }>(authenticateAs(other), "send_message", {
      p_client_id: crypto.randomUUID(),
      p_group_id: groupId,
      p_content: "mensagem do outro",
    });

    await deleteUser(leaver.id);

    const rows = await withPg(async (pg) => {
      const result = await pg.query<{ id: string; content: string | null; erased_at: string | null }>(
        "select id, content, erased_at from chat_messages where id in ($1, $2) order by id",
        [mine.id, theirs.id],
      );
      return result.rows;
    });
    const mineAfter = rows.find((r) => r.id === mine.id);
    const theirsAfter = rows.find((r) => r.id === theirs.id);
    expect(mineAfter?.content).toBeNull();
    expect(mineAfter?.erased_at).not.toBeNull();
    expect(theirsAfter?.content).toBe("mensagem do outro");
    expect(theirsAfter?.erased_at).toBeNull();
  });

  it("clears personal push, reads, counters, relationships and claimed guest names", async () => {
    const [leaver, other] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: leaver, accepted: [other], name: "Grupo da limpeza" });

    await service.rpc("claim_push_subscription", {
      p_user_id: leaver.id,
      p_channel: "web",
      p_endpoint_digest: Buffer.from(`digest-${crypto.randomUUID()}`),
      p_subscription_encrypted: "enc",
    });
    await rpcOk(authenticateAs(leaver), "send_message", {
      p_client_id: crypto.randomUUID(),
      p_group_id: groupId,
      p_content: "para marcar leitura",
    });
    await rpcOk(authenticateAs(other), "send_message", {
      p_client_id: crypto.randomUUID(),
      p_group_id: groupId,
      p_content: "mensagem lida pelo leaver",
    });
    const conversation = await rpcOk<{ messages: Array<{ id: string }> }>(
      authenticateAs(leaver),
      "get_conversation",
      { p_group_id: groupId, p_limit: 50 },
    );
    await rpcOk(authenticateAs(leaver), "mark_read", {
      p_group_id: groupId,
      p_last_read_message_id: conversation.messages[0]!.id,
    });
    await withPg(async (pg) => {
      await pg.query(
        "insert into rate_limit_counters (bucket, subject, window_start, count) values ('lookup', $1, now(), 1)",
        [leaver.id],
      );
      await pg.query("insert into user_blocks (blocker_id, blocked_id) values ($1, $2), ($2, $1)", [
        leaver.id,
        other.id,
      ]);
      await pg.query("insert into dm_opt_outs (user_id, other_user_id) values ($1, $2)", [other.id, leaver.id]);
      await pg.query(
        "insert into group_events (group_id, kind, actor_id, subject_user_id, payload) values ($1, 'guest_claimed', $2, $2, $3)",
        [groupId, leaver.id, JSON.stringify({ displayName: "Nome Verdadeiro" })],
      );
    });

    await deleteUser(leaver.id);

    const state = await withPg(async (pg) => {
      const subs = await pg.query("select 1 from push_subscriptions where user_id = $1", [leaver.id]);
      const reads = await pg.query("select 1 from conversation_reads where user_id = $1", [leaver.id]);
      const relationships = await pg.query(
        "select 1 from user_blocks where $1 in (blocker_id, blocked_id) union all select 1 from dm_opt_outs where $1 in (user_id, other_user_id)",
        [leaver.id],
      );
      const claimNames = await pg.query<{ name: string }>(
        "select payload->>'displayName' as name from group_events where kind = 'guest_claimed' and subject_user_id = $1",
        [leaver.id],
      );
      const counters = await pg.query("select 1 from rate_limit_counters where subject = $1", [leaver.id]);
      return {
        subs: subs.rowCount,
        reads: reads.rowCount,
        relationships: relationships.rowCount,
        claimNames: claimNames.rows.map((row) => row.name),
        counters: counters.rowCount,
      };
    });
    expect(state).toEqual({ subs: 0, reads: 0, relationships: 0, claimNames: ["Conta excluída"], counters: 0 });
  });

  it("revokes room capabilities and preserves finalized financial history", async () => {
    const [guestHost, participant] = await createTestUsers(2);

    const openRoom = crypto.randomUUID();
    await withPg(async (pg) => {
      await pg.query(
        "insert into assignment_rooms (id, host_user_id, group_target, header) values ($1, $2, $3::jsonb, $4::jsonb)",
        [openRoom, participant.id, JSON.stringify({ kind: "informal" }), JSON.stringify({ title: "Aberta" })],
      );
      await pg.query(
        "insert into guest_credentials.assignment_room_access (room_id, join_digest, join_expires_at, broadcast_topic) values ($1, $2, now() + interval '7 days', $3)",
        [openRoom, Buffer.from("ef".repeat(32), "hex"), `assignment-room:${"B".repeat(43)}`],
      );
      const hostRow = await pg.query<{ id: string }>(
        "insert into assignment_room_participants (room_id, id, ordinal, display_name, user_id) values ($1, $2, 0, 'Leaver host', $3) returning id",
        [openRoom, crypto.randomUUID(), participant.id],
      );
      await pg.query(
        "insert into guest_credentials.assignment_room_members (room_id, participant_id, token_digest, expires_at) values ($1, $2, $3, now() + interval '7 days')",
        [openRoom, hostRow.rows[0]!.id, Buffer.from("ab".repeat(32), "hex")],
      );
    });

    const finalizedRoom = crypto.randomUUID();
    await withPg(async (pg) => {
      await pg.query(
        "insert into assignment_rooms (id, host_user_id, group_target, header, status, expense_id) values ($1, $2, $3::jsonb, $4::jsonb, 'finalized', null)",
        [finalizedRoom, guestHost.id, JSON.stringify({ kind: "informal" }), JSON.stringify({ title: "Fechada" })],
      );
      await pg.query(
        "insert into guest_credentials.assignment_room_access (room_id, join_digest, join_expires_at, broadcast_topic) values ($1, $2, now() + interval '7 days', $3)",
        [finalizedRoom, Buffer.from("fe".repeat(32), "hex"), `assignment-room:${"C".repeat(43)}`],
      );
      await pg.query(
        "insert into assignment_room_participants (room_id, id, ordinal, display_name, user_id) values ($1, $2, 0, 'Outro host', $3)",
        [finalizedRoom, crypto.randomUUID(), guestHost.id],
      );
      const leaverRow = await pg.query<{ id: string }>(
        "insert into assignment_room_participants (room_id, id, ordinal, display_name, user_id) values ($1, $2, 1, 'Leaver', $3) returning id",
        [finalizedRoom, crypto.randomUUID(), participant.id],
      );
      await pg.query(
        "insert into assignment_room_items (room_id, id, ordinal, description, quantity_milliunits, unit_price_cents, total_price_cents) values ($1, $2, 0, 'Item', 1000, 1500, 1500)",
        [finalizedRoom, crypto.randomUUID()],
      );
      await pg.query(
        "insert into assignment_room_claims (room_id, item_id, participant_id, ticks) values ($1, (select id from assignment_room_items where room_id = $1 limit 1), $2, 500)",
        [finalizedRoom, leaverRow.rows[0]!.id],
      );
    });
    const hostedFinalized = crypto.randomUUID();
    await withPg((pg) =>
      pg.query(
        "insert into assignment_rooms (id, host_user_id, group_target, header, status, room_owner_key_ct) values ($1, $2, $3::jsonb, $4::jsonb, 'finalized', '\\xab')",
        [hostedFinalized, participant.id, JSON.stringify({ kind: "informal" }), JSON.stringify({ title: "Hospedada" })],
      ),
    );

    const finalizedBefore = await withPg(async (pg) => {
      const claims = await pg.query("select * from assignment_room_claims where room_id = $1", [finalizedRoom]);
      const items = await pg.query("select * from assignment_room_items where room_id = $1", [finalizedRoom]);
      return { claims: claims.rows, items: items.rows };
    });

    await deleteUser(participant.id);

    const after = await withPg(async (pg) => {
      const openRoomRow = await pg.query("select 1 from assignment_rooms where id = $1", [openRoom]);
      const tombstones = await pg.query<{ display_name: string; removed_at: string | null; room_id: string }>(
        "select display_name, removed_at, room_id from assignment_room_participants where user_id = $1 order by room_id",
        [participant.id],
      );
      const credentials = await pg.query(
        "select 1 from guest_credentials.assignment_room_members m join assignment_room_participants p on p.room_id = m.room_id and p.id = m.participant_id where p.user_id = $1",
        [participant.id],
      );
      const finalizedClaims = await pg.query("select * from assignment_room_claims where room_id = $1", [finalizedRoom]);
      const finalizedItems = await pg.query("select * from assignment_room_items where room_id = $1", [finalizedRoom]);
      return {
        openRoom: openRoomRow.rowCount,
        tombstones: tombstones.rows,
        credentials: credentials.rowCount,
        finalizedClaims: finalizedClaims.rows,
        finalizedItems: finalizedItems.rows,
      };
    });
    const hostedAfter = await withPg((pg) =>
      pg.query<{ room_owner_key_ct: Buffer | null }>("select room_owner_key_ct from assignment_rooms where id = $1", [hostedFinalized]),
    );
    expect(hostedAfter.rows).toEqual([{ room_owner_key_ct: null }]);

    expect(after.openRoom).toBe(0);
    expect(after.tombstones).toHaveLength(1);
    expect(after.tombstones[0]?.display_name).toBe("Conta excluída");
    expect(after.tombstones[0]?.removed_at).not.toBeNull();
    expect(after.tombstones[0]?.room_id).toBe(finalizedRoom);
    expect(after.credentials).toBe(0);
    expect(after.finalizedClaims).toEqual(finalizedBefore.claims);
    expect(after.finalizedItems).toEqual(finalizedBefore.items);
  });

  it("retries idempotently after application commit before auth deletion", async () => {
    const [ana, leaver] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [leaver], name: "Grupo do retry" });
    const [owner, debtor] = await Promise.all([createE2eeActor(ana), createE2eeActor(leaver)]);
    await owner.createExpense(lunchExpense(groupId, [ana.id, leaver.id]));
    await debtor.recordSettlement(payment({ groupId, fromId: leaver.id, toUserId: ana.id, amountCents: 800 }));
    const settled = await expectActorsAgree([owner], groupId);

    const first = await deleteUser(leaver.id);
    const afterFirst = await signedHistory([groupId], leaver.id);
    const second = await deleteUser(leaver.id);

    expect(new Date(second.deletedAt).getTime()).toBe(new Date(first.deletedAt).getTime());
    expect(await signedHistory([groupId], leaver.id)).toEqual(afterFirst);
    expect(await departures(groupId, leaver.id)).toBe(1);
    expect(await expectActorsAgree([owner], groupId)).toEqual(settled);
    const rows = await withPg(async (pg) => ({
      users: (await pg.query("select 1 from users where id = $1", [leaver.id])).rowCount,
      memberships: (await pg.query("select 1 from group_members where user_id = $1", [leaver.id])).rowCount,
    }));
    expect(rows).toEqual({ users: 1, memberships: 0 });
  });

  it("freezes the deleted account's net: an edit that moves it folds invalid, one that keeps it is accepted", async () => {
    const [ana, leaver, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [leaver, carla], name: "Grupo corrigido" });
    const [owner, debtor, peer] = await Promise.all([ana, leaver, carla].map(createE2eeActor));
    const lunch = lunchExpense(groupId, [ana.id, leaver.id]);
    await owner.createExpense(lunch);
    await debtor.recordSettlement(payment({ groupId, fromId: leaver.id, toUserId: ana.id, amountCents: 300 }));
    const before = await expectActorsAgree([owner, peer], groupId);

    await deleteUser(leaver.id);
    await owner.rotate(groupId);

    const moved = { ...lunch.payload, shares: [600, 1000] };
    const edit = { groupId, expenseId: lunch.expenseId, expectedVersionNo: 1, header: lunch.header, payload: moved };
    await expect(owner.editExpense(edit)).rejects.toMatchObject({ code: "former_member_balance" });
    const forced = await (await owner.prepareEdit(edit)).send();
    expect((await owner.sync(groupId)).expenses.get(lunch.expenseId)?.versions.find(({ versionNo }) => versionNo === 2))
      .toMatchObject({ valid: false, reason: "departed_member_net_change" });
    expect((await expectActorsAgree([owner, peer], groupId)).balances).toEqual(before.balances);

    const retitled = await owner.editExpense({
      groupId, expenseId: lunch.expenseId, expectedVersionNo: forced.versionNo,
      header: { ...lunch.header, title: "Correção histórica" }, payload: lunch.payload,
    });
    expect(retitled.versionNo).toBe(3);
    expect((await expectActorsAgree([owner, peer], groupId)).balances).toEqual(before.balances);
  });

  it("denies anon and authenticated deletion of self or another user", async () => {
    const [someone] = await createTestUsers(1);
    const anon = createClient<Database>(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
    const anonError = (await anon.rpc("delete_account", { p_user_id: someone.id })) as RpcResult<unknown>;
    expect(anonError.error?.message).toMatch(/permission denied/i);

    const authError = await expectRpcError(
      authenticateAs(someone).rpc("delete_account", { p_user_id: someone.id }),
    );
    expect(authError).toMatch(/permission denied/i);
  });

  it("waits for an in-flight group writer, then refuses the deleted account's prepared append", async () => {
    const [ana, leaver] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [leaver], name: "Grupo da disputa" });
    const [owner, debtor] = await Promise.all([createE2eeActor(ana), createE2eeActor(leaver)]);
    await owner.createExpense(lunchExpense(groupId, [ana.id, leaver.id]));
    const late = await debtor.prepareSettlement(payment({ groupId, fromId: leaver.id, toUserId: ana.id, amountCents: 800 }));

    const deleter = new Client({ connectionString: process.env.SUPABASE_DB_URL });
    const writer = new Client({ connectionString: process.env.SUPABASE_DB_URL });
    await deleter.connect();
    await writer.connect();
    try {
      await writer.query("begin");
      await writer.query("select public.lock_group($1)", [groupId]);

      await deleter.query("set lock_timeout = '1s'");
      await expect(
        deleter.query("select public.delete_account($1)", [leaver.id]),
      ).rejects.toThrow(/lock timeout|canceling statement/);
      const live = await profileOf(leaver.id);
      expect(live?.deleted_at).toBeNull();

      await writer.query("commit");
      await deleter.query("select public.delete_account($1)", [leaver.id]);
    } finally {
      await writer.end().catch(() => {});
      await deleter.end().catch(() => {});
    }

    await expect(late.send()).rejects.toMatchObject({ code: "account_deleted" });
    expect((await owner.sync(groupId)).settlements.size).toBe(0);
  });
});
