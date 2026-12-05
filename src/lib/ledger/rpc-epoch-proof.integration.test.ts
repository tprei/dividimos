import { describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  authenticateAs,
  createE2eeActor,
  createGroupArgs,
  createTestUsers,
  expectRpcError,
  type KeyedCreateArgs,
  requireGroupRotation,
  testWraps,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";
import { fromPgBytea, toHex, toPgBytea } from "@/lib/e2ee/bytes";
import type { EpochProof } from "@/lib/e2ee/epoch-proof";
import { randomBytes } from "@/lib/e2ee/hash";
import { inviteLinkArgs } from "@/test/e2ee-actor";
import { epochProofArgs } from "@/test/e2ee-actor-keyring";
import { createKeyedGroup } from "@/test/e2ee-actor-fixtures";

type RpcResult<T> = { data: T | null; error: { message: string } | null };

type StoredEpoch = {
  commitment: string | null;
  signature: string | null;
  creator_generation: number | null;
  created_by: string;
};

async function rpcOk<T>(client: SupabaseClient, fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = (await client.rpc(fn, args)) as RpcResult<T>;
  if (error) throw new Error(`${fn} failed: ${error.message}`);
  if (data === null) throw new Error(`${fn} returned no data`);
  return data;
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

function pgBytes(length: number): string {
  return toPgBytea(randomBytes(length));
}

async function countRows(sql: string, params: unknown[]): Promise<number> {
  const result = await withPg((db) => db.query<{ count: string }>(sql, params));
  return Number(result.rows[0].count);
}

function groupCount(groupId: string): Promise<number> {
  return countRows("select count(*) from public.groups where id = $1", [groupId]);
}

function directMessageCount(a: TestUser, b: TestUser): Promise<number> {
  return countRows(
    "select count(*) from public.groups where kind = 'dm' and $1 in (dm_user_a, dm_user_b) and $2 in (dm_user_a, dm_user_b)",
    [a.id, b.id],
  );
}

async function storedEpoch(groupId: string): Promise<StoredEpoch> {
  const result = await withPg((db) =>
    db.query<StoredEpoch>(
      "select encode(commitment, 'hex') as commitment, encode(signature, 'hex') as signature, " +
        "creator_generation, created_by from public.group_epochs where group_id = $1 and epoch = 1",
      [groupId],
    ),
  );
  return result.rows[0];
}

async function currentEpoch(groupId: string): Promise<number | null> {
  const result = await withPg((db) =>
    db.query<{ current_epoch: number | null }>("select current_epoch from public.groups where id = $1", [groupId]),
  );
  return result.rows[0].current_epoch;
}

type StructuralEvent = {
  id: string;
  kind: string;
  actor_id: string;
  subject_user_id: string | null;
  payload: { userIds: string[] };
  ledger_expense_id: string | null;
  ledger_settlement_id: string | null;
  ledger_seq: string | null;
};

async function structuralEvents(groupId: string): Promise<StructuralEvent[]> {
  const result = await withPg((db) =>
    db.query<StructuralEvent>(
      "select id::text as id, kind, actor_id, subject_user_id, payload, ledger_expense_id, ledger_settlement_id, ledger_seq " +
        "from public.group_events where group_id = $1 order by id",
      [groupId],
    ),
  );
  return result.rows;
}

async function committedGroup(creator: TestUser, members: readonly TestUser[] = []): Promise<string> {
  const groupId = crypto.randomUUID();
  const args = await createGroupArgs(creator, "Comprometido", members.map((member) => member.id), groupId);
  await rpcOk(authenticateAs(creator), "create_group", args);
  return groupId;
}

async function directMessage(actor: TestUser, invitee: TestUser): Promise<string> {
  const groupId = crypto.randomUUID();
  const { args } = await keyringArgs({ actor, groupId, epoch: 1, wrapped: [actor, invitee] });
  const ack = await rpcOk<{ groupId: string }>(authenticateAs(actor), "get_or_create_dm", {
    p_user_id: invitee.id,
    ...args,
  });
  return ack.groupId;
}

type WireProof = {
  groupId: string;
  epoch: number;
  creatorId: string;
  creatorGeneration: number;
  commitment: string;
  signature: string;
};

type GroupState = { current_epoch: number | null; rotation_required: boolean; epochs: number };

type KeyringInput = { actor: TestUser; groupId: string; epoch: number; wrapped: TestUser[] };

function wireOf(proof: EpochProof): WireProof {
  return {
    groupId: proof.groupId,
    epoch: proof.epoch,
    creatorId: proof.creatorId,
    creatorGeneration: proof.creatorGeneration,
    commitment: toPgBytea(proof.commitment),
    signature: toPgBytea(proof.signature),
  };
}

function createdWire(creator: TestUser, args: KeyedCreateArgs): WireProof {
  return {
    groupId: args.p_group_id,
    epoch: 1,
    creatorId: creator.id,
    creatorGeneration: args.p_creator_generation,
    commitment: args.p_commitment,
    signature: args.p_signature,
  };
}

async function groupProofs(client: SupabaseClient, groupId: string): Promise<WireProof[]> {
  const state = await rpcOk<{ epochs: WireProof[] }>(client, "get_group_keyring_state", { p_group_id: groupId });
  return state.epochs;
}

async function rpcVoid(client: SupabaseClient, fn: string, args: Record<string, unknown>): Promise<void> {
  const { error } = (await client.rpc(fn, args)) as RpcResult<unknown>;
  if (error) throw new Error(`${fn} failed: ${error.message}`);
}

function rotateErrorCode(client: SupabaseClient, args: Record<string, unknown>): Promise<string> {
  return rpcErrorCode(client, "rotate_group_epoch", { p_expected_epoch: 1, ...args });
}

async function execSql(sql: string, params: unknown[]): Promise<void> {
  await withPg((db) => db.query(sql, params));
}

async function inviteLinkStates(groupId: string): Promise<{ is_active: boolean; cleared: boolean }[]> {
  const result = await withPg((db) =>
    db.query<{ is_active: boolean; cleared: boolean }>(
      "select is_active, sealed_keyring is null as cleared from public.group_invite_links where group_id = $1",
      [groupId],
    ),
  );
  return result.rows;
}

async function rekeyUser(user: TestUser): Promise<void> {
  await execSql(
    "update public.account_keys set superseded_at = now() where user_id = $1 and superseded_at is null",
    [user.id],
  );
  await execSql(
    "insert into public.account_keys (user_id, generation, identity_public_key, encryption_public_key) " +
      "values ($1, 2, extensions.gen_random_bytes(32), extensions.gen_random_bytes(32))",
    [user.id],
  );
}

async function groupState(groupId: string): Promise<GroupState> {
  const result = await withPg((db) =>
    db.query<GroupState>(
      "select g.current_epoch, g.rotation_required_at is not null as rotation_required, " +
        "(select count(*)::int from public.group_epochs e where e.group_id = g.id) as epochs " +
        "from public.groups g where g.id = $1",
      [groupId],
    ),
  );
  return result.rows[0];
}

async function keyringArgs(input: KeyringInput) {
  const { actor, groupId, epoch, wrapped } = input;
  const signer = await createE2eeActor(actor);
  const recipients = await Promise.all(wrapped.map(async (user) => (await createE2eeActor(user)).publicKey()));
  const { proof, wraps } = await signer.prepareKeyring({ groupId, epoch, recipients });
  return { args: { p_group_id: groupId, p_wraps: wraps, ...epochProofArgs(proof) }, proof, wraps };
}

async function initializedGroup(owner: TestUser, invitee: TestUser): Promise<{ groupId: string; first: WireProof }> {
  const groupId = crypto.randomUUID();
  const args = await createGroupArgs(owner, "Comprometido", [invitee.id], groupId);
  await rpcVoid(authenticateAs(owner), "create_group", args);
  return { groupId, first: createdWire(owner, args) };
}

async function mixedGroup(owner: TestUser, invitee: TestUser): Promise<{ groupId: string; committed: WireProof[] }> {
  const wrapped = [owner, invitee];
  const groupId = crypto.randomUUID();
  const first = await createGroupArgs(owner, "Mista", [invitee.id], groupId);
  const client = authenticateAs(owner);
  await rpcVoid(client, "create_group", first);
  const second = await keyringArgs({ actor: owner, groupId, epoch: 2, wrapped });
  await requireGroupRotation(groupId);
  await rpcVoid(client, "rotate_group_epoch", { ...second.args, p_expected_epoch: 1 });
  const third = await keyringArgs({ actor: owner, groupId, epoch: 3, wrapped });
  await requireGroupRotation(groupId);
  await rpcVoid(client, "rotate_group_epoch", { ...third.args, p_expected_epoch: 2 });
  return { groupId, committed: [createdWire(owner, first), wireOf(second.proof), wireOf(third.proof)] };
}

describe.skipIf(!isIntegrationTestReady)("committed epoch proofs", () => {
  describe("create_group", () => {
    it("stores the creator's proof with the epoch-1 keyring", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const groupId = crypto.randomUUID();
      const args = await createGroupArgs(ana, "Viagem", [bruno.id], groupId);

      await rpcOk(authenticateAs(ana), "create_group", args);

      expect(await storedEpoch(groupId)).toEqual({
        commitment: toHex(fromPgBytea(args.p_commitment)),
        signature: toHex(fromPgBytea(args.p_signature)),
        creator_generation: args.p_creator_generation,
        created_by: ana.id,
      });
      const state = await rpcOk<{ epochs: unknown[] }>(authenticateAs(ana), "get_group_keyring_state", {
        p_group_id: groupId,
      });
      expect(state.epochs).toEqual([createdWire(ana, args)]);
      expect(await groupState(groupId)).toEqual({ current_epoch: 1, rotation_required: false, epochs: 1 });
      expect(await groupProofs(authenticateAs(bruno), groupId)).toEqual([createdWire(ana, args)]);
    });

    it("sets epoch 1 and records the invitation event under the returned id", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const groupId = crypto.randomUUID();
      const args = await createGroupArgs(ana, "Evento", [bruno.id], groupId);
      const ack = await rpcOk<{ groupId: string; eventId: number }>(authenticateAs(ana), "create_group", args);

      expect(await currentEpoch(groupId)).toBe(1);
      expect(await countRows("select count(*) from public.keyring_wraps where group_id = $1", [groupId])).toBe(2);
      expect(await structuralEvents(groupId)).toEqual([
        {
          id: String(ack.eventId),
          kind: "member_invited",
          actor_id: ana.id,
          subject_user_id: bruno.id,
          payload: { userIds: [bruno.id] },
          ledger_expense_id: null,
          ledger_settlement_id: null,
          ledger_seq: null,
        },
      ]);
    });

    it("denies anonymous callers", async () => {
      const [ana] = await createTestUsers(1);
      const groupId = crypto.randomUUID();
      const args = await createGroupArgs(ana, "Anônimo", [], groupId);
      const message = await rpcErrorCode(anonClient(), "create_group", args);

      expect(message).toMatch(/permission denied/i);
      expect(await groupCount(groupId)).toBe(0);
    });

    it.each([
      { label: "commitment of 31 bytes", override: { p_commitment: pgBytes(31) } },
      { label: "signature of 63 bytes", override: { p_signature: pgBytes(63) } },
      { label: "missing commitment", override: { p_commitment: null } },
      { label: "generation zero", override: { p_creator_generation: 0 } },
    ])("refuses a $label before writing anything", async ({ override }) => {
      const [ana] = await createTestUsers(1);
      const groupId = crypto.randomUUID();
      const args = await createGroupArgs(ana, "Forjado", [], groupId);
      const code = await rpcErrorCode(authenticateAs(ana), "create_group", { ...args, ...override });

      expect(code).toBe("invalid_argument");
      expect(await groupCount(groupId)).toBe(0);
    });

    it("refuses a creator without an active key generation", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const groupId = crypto.randomUUID();
      const args = await createGroupArgs(bruno, "Sem chave", [], groupId);
      const code = await rpcErrorCode(authenticateAs(ana), "create_group", args);

      expect(code).toBe("no_account_keys");
      expect(await groupCount(groupId)).toBe(0);
    });

    it("refuses a proof for a generation other than the active one", async () => {
      const [ana] = await createTestUsers(1);
      const groupId = crypto.randomUUID();
      const args = await createGroupArgs(ana, "Geração errada", [], groupId);
      const code = await rpcErrorCode(authenticateAs(ana), "create_group", {
        ...args,
        p_creator_generation: args.p_creator_generation + 1,
      });

      expect(code).toBe("stale_account_key");
      expect(await groupCount(groupId)).toBe(0);
    });

    it("refuses an id that already exists", async () => {
      const [ana] = await createTestUsers(1);
      const groupId = await committedGroup(ana);
      const args = await createGroupArgs(ana, "Segundo", [], groupId);
      const code = await rpcErrorCode(authenticateAs(ana), "create_group", args);

      expect(code).toBe("invalid_argument");
    });

    it("refuses wraps sealed to a superseded recipient generation", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const groupId = crypto.randomUUID();
      const args = await createGroupArgs(ana, "Geração anterior", [bruno.id], groupId);
      await rekeyUser(bruno);

      const code = await rpcErrorCode(authenticateAs(ana), "create_group", args);

      expect(code).toBe("incomplete_wraps");
      expect(await groupCount(groupId)).toBe(0);
    });

    it("rolls the group back when the wraps miss a member", async () => {
      const [ana, bruno] = await createTestUsers(2);
      // bruno needs keys so the miss is incomplete_wraps, not recipient_has_no_keys
      await createE2eeActor(bruno);
      const groupId = crypto.randomUUID();
      const args = await createGroupArgs(ana, "Incompleto", [], groupId);
      const code = await rpcErrorCode(authenticateAs(ana), "create_group", { ...args, p_member_ids: [bruno.id] });

      expect(code).toBe("incomplete_wraps");
      expect(await groupCount(groupId)).toBe(0);
    });
  });

  describe("get_or_create_dm", () => {
    it("creates the direct message with the committed epoch-1 keyring", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const groupId = crypto.randomUUID();
      const { args, proof } = await keyringArgs({ actor: ana, groupId, epoch: 1, wrapped: [ana, bruno] });

      const ack = await rpcOk<{ groupId: string; created: boolean }>(authenticateAs(ana), "get_or_create_dm", {
        p_user_id: bruno.id,
        ...args,
      });

      expect(ack).toMatchObject({ groupId, created: true });
      expect(await storedEpoch(groupId)).toEqual({
        commitment: toHex(proof.commitment),
        signature: toHex(proof.signature),
        creator_generation: proof.creatorGeneration,
        created_by: ana.id,
      });
    });

    it("sets epoch 1 and records the invitation event under the returned id", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const groupId = crypto.randomUUID();
      const { args } = await keyringArgs({ actor: ana, groupId, epoch: 1, wrapped: [ana, bruno] });
      const ack = await rpcOk<{ groupId: string; eventId: number; created: boolean }>(
        authenticateAs(ana),
        "get_or_create_dm",
        {
          p_user_id: bruno.id,
          ...args,
        },
      );

      expect(await currentEpoch(groupId)).toBe(1);
      expect(await structuralEvents(groupId)).toEqual([
        {
          id: String(ack.eventId),
          kind: "member_invited",
          actor_id: ana.id,
          subject_user_id: bruno.id,
          payload: { userIds: [bruno.id] },
          ledger_expense_id: null,
          ledger_settlement_id: null,
          ledger_seq: null,
        },
      ]);
    });

    it("returns the existing direct message and ignores the wraps and proof", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const existing = await directMessage(ana, bruno);
      const bogusId = crypto.randomUUID();
      const { args } = await keyringArgs({ actor: ana, groupId: bogusId, epoch: 1, wrapped: [ana, bruno] });
      const ack = await rpcOk<{ groupId: string; created: boolean }>(authenticateAs(ana), "get_or_create_dm", {
        p_user_id: bruno.id,
        ...args,
      });

      expect(ack).toMatchObject({ groupId: existing, created: false });
      expect(await groupCount(bogusId)).toBe(0);
    });

    it("gives racing creators one direct message and the loser sees it as existing", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const candidates = [crypto.randomUUID(), crypto.randomUUID()];
      const requests = [];
      for (const groupId of candidates) {
        requests.push((await keyringArgs({ actor: ana, groupId, epoch: 1, wrapped: [ana, bruno] })).args);
      }
      const acks = await Promise.all(
        requests.map((args) =>
          rpcOk<{ groupId: string; created: boolean }>(authenticateAs(ana), "get_or_create_dm", {
            p_user_id: bruno.id,
            ...args,
          }),
        ),
      );

      const winners = acks.filter((ack) => ack.created);
      expect(winners).toHaveLength(1);
      expect(acks.map((ack) => ack.groupId)).toEqual([winners[0].groupId, winners[0].groupId]);
      expect(await directMessageCount(ana, bruno)).toBe(1);
      const counts = await Promise.all(candidates.map((groupId) => groupCount(groupId)));
      expect(counts).toEqual(candidates.map((groupId) => (groupId === winners[0].groupId ? 1 : 0)));
    });

    it("sends a call without proof parameters or a group id, which refuses to create", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const code = await rpcErrorCode(authenticateAs(ana), "get_or_create_dm", {
        p_user_id: bruno.id,
        p_wraps: null,
        p_group_id: null,
        p_commitment: null,
        p_signature: null,
        p_creator_generation: null,
      });

      expect(code).toBe("keyring_required");
      expect(await directMessageCount(ana, bruno)).toBe(0);
    });

    it("refuses to create without a group id", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const groupId = crypto.randomUUID();
      const { args } = await keyringArgs({ actor: ana, groupId, epoch: 1, wrapped: [ana, bruno] });
      const code = await rpcErrorCode(authenticateAs(ana), "get_or_create_dm", {
        p_user_id: bruno.id,
        ...args,
        p_group_id: null,
      });

      expect(code).toBe("keyring_required");
      expect(await directMessageCount(ana, bruno)).toBe(0);
    });

    it.each([
      { label: "commitment of 31 bytes", override: { p_commitment: pgBytes(31) } },
      { label: "signature of 63 bytes", override: { p_signature: pgBytes(63) } },
      { label: "missing commitment", override: { p_commitment: null } },
      { label: "generation zero", override: { p_creator_generation: 0 } },
    ])("refuses a $label when creating", async ({ override }) => {
      const [ana, bruno] = await createTestUsers(2);
      const groupId = crypto.randomUUID();
      const { args } = await keyringArgs({ actor: ana, groupId, epoch: 1, wrapped: [ana, bruno] });
      const code = await rpcErrorCode(authenticateAs(ana), "get_or_create_dm", {
        p_user_id: bruno.id,
        ...args,
        ...override,
      });

      expect(code).toBe("invalid_argument");
      expect(await directMessageCount(ana, bruno)).toBe(0);
    });

    it("refuses a proof for a generation other than the active one", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const groupId = crypto.randomUUID();
      const { args, proof } = await keyringArgs({ actor: ana, groupId, epoch: 1, wrapped: [ana, bruno] });
      const code = await rpcErrorCode(authenticateAs(ana), "get_or_create_dm", {
        p_user_id: bruno.id,
        ...args,
        p_creator_generation: proof.creatorGeneration + 1,
      });

      expect(code).toBe("stale_account_key");
      expect(await directMessageCount(ana, bruno)).toBe(0);
    });

    it("rolls the direct message back when the wraps miss the invitee", async () => {
      const [ana, bruno] = await createTestUsers(2);
      await createE2eeActor(bruno);
      const groupId = crypto.randomUUID();
      const { args } = await keyringArgs({ actor: ana, groupId, epoch: 1, wrapped: [ana] });
      const code = await rpcErrorCode(authenticateAs(ana), "get_or_create_dm", {
        p_user_id: bruno.id,
        ...args,
      });

      expect(code).toBe("incomplete_wraps");
      expect(await directMessageCount(ana, bruno)).toBe(0);
    });

    it("refuses a direct message the invitee has opted out of", async () => {
      const [ana, bruno] = await createTestUsers(2);
      await withPg((db) =>
        db.query("insert into public.dm_opt_outs (user_id, other_user_id) values ($1, $2)", [bruno.id, ana.id]),
      );
      const groupId = crypto.randomUUID();
      const { args } = await keyringArgs({ actor: ana, groupId, epoch: 1, wrapped: [ana, bruno] });
      const code = await rpcErrorCode(authenticateAs(ana), "get_or_create_dm", {
        p_user_id: bruno.id,
        ...args,
      });

      expect(code).toBe("member_excluded");
      expect(await directMessageCount(ana, bruno)).toBe(0);
    });

    it("denies anonymous callers", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const groupId = crypto.randomUUID();
      const { args } = await keyringArgs({ actor: ana, groupId, epoch: 1, wrapped: [ana, bruno] });
      const message = await rpcErrorCode(anonClient(), "get_or_create_dm", {
        p_user_id: bruno.id,
        ...args,
      });

      expect(message).toMatch(/permission denied/i);
      expect(await directMessageCount(ana, bruno)).toBe(0);
    });
  });

  describe("initialize_group_keyring", () => {
    it("refuses a caller outside the group", async () => {
      const [ana, bruno, carla] = await createTestUsers(3);
      const { groupId } = await initializedGroup(ana, bruno);
      const { args } = await keyringArgs({ actor: carla, groupId, epoch: 1, wrapped: [ana, bruno] });

      expect(await rpcErrorCode(authenticateAs(carla), "initialize_group_keyring", args)).toBe("not_a_member");
      expect(await groupState(groupId)).toEqual({ current_epoch: 1, rotation_required: false, epochs: 1 });
    });

    it("refuses a group that already has a keyring", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const { groupId } = await initializedGroup(ana, bruno);
      const { args } = await keyringArgs({ actor: ana, groupId, epoch: 1, wrapped: [ana, bruno] });

      expect(await rpcErrorCode(authenticateAs(ana), "initialize_group_keyring", args)).toBe("keyring_exists");
      expect(await groupState(groupId)).toEqual({ current_epoch: 1, rotation_required: false, epochs: 1 });
    });

    it("refuses a null group when initializing", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const { groupId } = await initializedGroup(ana, bruno);
      const { args } = await keyringArgs({ actor: ana, groupId, epoch: 1, wrapped: [ana, bruno] });

      const message = await rpcErrorCode(authenticateAs(ana), "initialize_group_keyring", {
        ...args,
        p_group_id: null,
      });

      expect(message).toBe("invalid_argument");
      expect(await groupState(groupId)).toEqual({ current_epoch: 1, rotation_required: false, epochs: 1 });
    });
  });

  describe("rotate_group_epoch", () => {
    it("stores the next epoch's proof and clears the rotation flag", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const { groupId, first } = await initializedGroup(ana, bruno);
      await requireGroupRotation(groupId);
      const { args, proof } = await keyringArgs({ actor: ana, groupId, epoch: 2, wrapped: [ana, bruno] });

      const result = await rpcOk<{ epoch: number }>(authenticateAs(ana), "rotate_group_epoch", {
        ...args,
        p_expected_epoch: 1,
      });

      expect(result).toEqual({ epoch: 2 });
      expect(await groupState(groupId)).toEqual({ current_epoch: 2, rotation_required: false, epochs: 2 });
      expect(await groupProofs(authenticateAs(bruno), groupId)).toEqual([first, wireOf(proof)]);
    });

    it("refuses a caller outside the group", async () => {
      const [ana, bruno, carla] = await createTestUsers(3);
      const { groupId } = await initializedGroup(ana, bruno);
      const { args } = await keyringArgs({ actor: carla, groupId, epoch: 2, wrapped: [ana, bruno] });

      expect(await rotateErrorCode(authenticateAs(carla), args)).toBe("not_a_member");
      expect(await groupState(groupId)).toMatchObject({ current_epoch: 1, epochs: 1 });
    });

    it.each([
      { code: "invalid_argument", label: "a null group", override: { p_group_id: null } },
      { code: "invalid_argument", label: "a null expected epoch", override: { p_expected_epoch: null } },
      { code: "invalid_argument", label: "a 31-byte commitment", override: { p_commitment: pgBytes(31) } },
      { code: "invalid_argument", label: "a 63-byte signature", override: { p_signature: pgBytes(63) } },
      { code: "invalid_argument", label: "a partial proof", override: { p_signature: null } },
      { code: "invalid_argument", label: "an empty wraps array", override: { p_wraps: [] } },
      { code: "invalid_argument", label: "wraps that are not an array", override: { p_wraps: {} } },
      {
        code: "invalid_argument",
        label: "a malformed wrap",
        override: { p_wraps: [{ epoch: 1, recipientId: "nope", recipientGeneration: 1 }] },
      },
      { code: "stale_epoch", label: "a stale expected epoch", override: { p_expected_epoch: 2 } },
      { code: "stale_account_key", label: "a stale creator generation", override: { p_creator_generation: 2 } },
    ])("refuses $label when rotating", async ({ code, override }) => {
      const [ana, bruno] = await createTestUsers(2);
      const { groupId } = await initializedGroup(ana, bruno);
      const { args } = await keyringArgs({ actor: ana, groupId, epoch: 2, wrapped: [ana, bruno] });
      await requireGroupRotation(groupId);

      expect(await rotateErrorCode(authenticateAs(ana), { ...args, ...override })).toBe(code);
      expect(await groupState(groupId)).toMatchObject({ current_epoch: 1, epochs: 1 });
    });

    it("refuses rotation at the epoch limit", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const { groupId } = await initializedGroup(ana, bruno);
      const { args: committed } = await keyringArgs({ actor: ana, groupId, epoch: 1000, wrapped: [ana, bruno] });
      await execSql(
        `with inserted_epoch as (
           insert into public.group_epochs (group_id, epoch, created_by, commitment, signature, creator_generation)
           select group_id, 1000, created_by, $2::bytea, $3::bytea, creator_generation
           from public.group_epochs where group_id = $1 and epoch = 1
           returning group_id, epoch
         )
         update public.groups g set current_epoch = e.epoch from inserted_epoch e where g.id = e.group_id`,
        [groupId, committed.p_commitment, committed.p_signature],
      );
      const { args } = await keyringArgs({ actor: ana, groupId, epoch: 1001, wrapped: [ana, bruno] });

      expect(await rotateErrorCode(authenticateAs(ana), { ...args, p_expected_epoch: 1000 })).toBe("epoch_limit");
      expect(await groupState(groupId)).toMatchObject({ current_epoch: 1000, epochs: 2 });
    });

    it("ignores a spent group rotation bucket on a flagged group", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const { groupId } = await initializedGroup(ana, bruno);
      await execSql(
        "select public.increment_rate_limit('keyring.rotate', $1, 12, 86400) from generate_series(1, 12)",
        [groupId],
      );
      await requireGroupRotation(groupId);
      const { args } = await keyringArgs({ actor: ana, groupId, epoch: 2, wrapped: [ana, bruno] });

      expect(await rpcOk<{ epoch: number }>(authenticateAs(ana), "rotate_group_epoch", {
        ...args,
        p_expected_epoch: 1,
      })).toEqual({ epoch: 2 });
      expect(await groupState(groupId)).toEqual({ current_epoch: 2, rotation_required: false, epochs: 2 });
    });

    it("refuses an unflagged rotation before checking the proof", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const { groupId } = await initializedGroup(ana, bruno);
      const { args } = await keyringArgs({ actor: ana, groupId, epoch: 2, wrapped: [ana, bruno] });
      await execSql("update public.account_keys set superseded_at = now() where user_id = $1", [ana.id]);

      expect(await rotateErrorCode(authenticateAs(ana), args)).toBe("invalid_operation");
      expect(await groupState(groupId)).toMatchObject({ current_epoch: 1, epochs: 1 });
    });

    it("refuses a creator whose account keys were superseded", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const { groupId } = await initializedGroup(ana, bruno);
      const { args } = await keyringArgs({ actor: ana, groupId, epoch: 2, wrapped: [ana, bruno] });
      await requireGroupRotation(groupId);
      await execSql("update public.account_keys set superseded_at = now() where user_id = $1", [ana.id]);

      expect(await rotateErrorCode(authenticateAs(ana), args)).toBe("no_account_keys");
    });

    it("refuses a recipient whose account keys were superseded", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const { groupId } = await initializedGroup(ana, bruno);
      await requireGroupRotation(groupId);
      await execSql("update public.account_keys set superseded_at = now() where user_id = $1", [bruno.id]);
      const { args } = await keyringArgs({ actor: ana, groupId, epoch: 2, wrapped: [ana] });

      expect(await rotateErrorCode(authenticateAs(ana), args)).toBe("recipient_has_no_keys");
      expect(await groupState(groupId)).toMatchObject({ current_epoch: 1, epochs: 1 });
    });

    it("refuses wraps that miss a member", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const { groupId } = await initializedGroup(ana, bruno);
      await requireGroupRotation(groupId);
      const { args } = await keyringArgs({ actor: ana, groupId, epoch: 2, wrapped: [ana] });

      expect(await rotateErrorCode(authenticateAs(ana), args)).toBe("incomplete_wraps");
      expect(await groupState(groupId)).toMatchObject({ current_epoch: 1, epochs: 1 });
    });

    it("refuses wraps sealed to an unregistered recipient generation", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const { groupId } = await initializedGroup(ana, bruno);
      await requireGroupRotation(groupId);
      const { args, wraps } = await keyringArgs({ actor: ana, groupId, epoch: 2, wrapped: [ana, bruno] });
      const stale = wraps.map((wrap) => ({ ...wrap, recipientGeneration: 2 }));

      expect(await rotateErrorCode(authenticateAs(ana), { ...args, p_wraps: stale })).toBe("incomplete_wraps");
      expect(await groupState(groupId)).toMatchObject({ current_epoch: 1, epochs: 1 });
    });

    it("refuses wraps sealed to a superseded recipient generation and accepts the active re-wrap", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const { groupId } = await initializedGroup(ana, bruno);
      const { args } = await keyringArgs({ actor: ana, groupId, epoch: 2, wrapped: [ana, bruno] });
      await requireGroupRotation(groupId);
      await rekeyUser(bruno);

      const client = authenticateAs(ana);
      expect(await rotateErrorCode(client, args)).toBe("incomplete_wraps");
      expect(await groupState(groupId)).toMatchObject({ current_epoch: 1, epochs: 1 });

      const rotated = await rpcOk<{ epoch: number }>(client, "rotate_group_epoch", {
        ...args,
        p_expected_epoch: 1,
        p_wraps: await testWraps([ana, bruno], [2]),
      });
      expect(rotated).toEqual({ epoch: 2 });
      expect(await groupState(groupId)).toMatchObject({ current_epoch: 2, epochs: 2 });
    });

    it("deactivates invite links and clears their sealed keyrings on rotation", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
      const { args: link } = await inviteLinkArgs(await createE2eeActor(ana), groupId);
      await rpcVoid(authenticateAs(ana), "create_invite_link", link);
      expect(await inviteLinkStates(groupId)).toEqual([{ is_active: true, cleared: false }]);

      const { args: next } = await keyringArgs({ actor: ana, groupId, epoch: 2, wrapped: [ana, bruno] });
      await requireGroupRotation(groupId);
      await rpcVoid(authenticateAs(ana), "rotate_group_epoch", { ...next, p_expected_epoch: 1 });
      expect(await inviteLinkStates(groupId)).toEqual([{ is_active: false, cleared: true }]);
    });
  });

  describe("keyring proof reads", () => {
    it("returns committed proofs in epoch order", async () => {
      const [ana, bruno, carla] = await createTestUsers(3);
      const { groupId, committed } = await mixedGroup(ana, bruno);

      expect(await groupProofs(authenticateAs(bruno), groupId)).toEqual(committed);
      const mine = (await rpcOk<{ epochs: WireProof[] }>(authenticateAs(bruno), "get_my_keyring_state", {})).epochs;
      expect(mine).toEqual(committed);
      expect((await rpcOk<{ epochs: WireProof[] }>(authenticateAs(carla), "get_my_keyring_state", {})).epochs).toEqual([]);
    });

    it("refuses outsiders and a null group on group proof reads", async () => {
      const [ana, bruno, carla] = await createTestUsers(3);
      const { groupId } = await initializedGroup(ana, bruno);

      const outsider = await rpcErrorCode(authenticateAs(carla), "get_group_keyring_state", { p_group_id: groupId });
      const nullGroup = await rpcErrorCode(authenticateAs(ana), "get_group_keyring_state", { p_group_id: null });

      expect(outsider).toBe("not_a_member");
      expect(nullGroup).toBe("invalid_argument");
    });
  });

  describe("keyring RPCs for anonymous callers", () => {
    const groupId = crypto.randomUUID();
    const proofArgs = { p_commitment: pgBytes(32), p_signature: pgBytes(64), p_creator_generation: 1 };

    it.each([
      { fn: "initialize_group_keyring", args: { p_group_id: groupId, p_wraps: [], ...proofArgs } },
      { fn: "rotate_group_epoch", args: { p_group_id: groupId, p_expected_epoch: 1, p_wraps: [], ...proofArgs } },
      { fn: "get_group_keyring_state", args: { p_group_id: groupId } },
      { fn: "get_my_keyring_state", args: {} },
    ])("denies anonymous callers of $fn", async ({ fn, args }) => {
      expect(await rpcErrorCode(anonClient(), fn, args)).toMatch(/permission denied/i);
    });
  });

  describe("retired keyless identities", () => {
    const retired = [
      "create_group(text,uuid[])",
      "create_group(uuid,text,uuid[],jsonb)",
      "invite_member(uuid,uuid)",
      "create_invite_link(uuid,timestamptz,integer)",
      "initialize_group_keyring(uuid,jsonb)",
      "rotate_group_epoch(uuid,integer,jsonb)",
      "create_assignment_room(uuid,jsonb,jsonb,jsonb,jsonb,text)",
      "get_my_keyring_proofs()",
      "get_group_keyring_proofs(uuid)",
      "emit_event(uuid,public.event_kind,uuid,uuid,uuid,uuid,jsonb)",
      "get_or_create_dm(uuid)",
      "get_or_create_dm(uuid,jsonb,uuid)",
    ];

    it("leaves none of the twelve identities in the catalog", async () => {
      const { rows } = await withPg((db) =>
        db.query<{ signature: string }>(
          "SELECT signature FROM unnest($1::text[]) AS signature WHERE to_regprocedure('public.' || signature) IS NOT NULL",
          [retired],
        ),
      );
      expect(rows).toEqual([]);
    });

    it("keeps exactly one get_or_create_dm overload", async () => {
      const { rows } = await withPg((db) =>
        db.query<{ count: string }>(
          `SELECT count(*)::text AS count FROM pg_proc
           WHERE pronamespace = 'public'::regnamespace AND proname = 'get_or_create_dm'`,
        ),
      );
      expect(rows).toEqual([{ count: "1" }]);
    });
  });
});
