import { describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  authenticateAs,
  createExpense,
  createGroup,
  createGroupWithMembers,
  createTestUsers,
  expectRpcError,
  registerTestKeys,
  testWraps,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";
import { toHex, toPgBytea } from "@/lib/e2ee/bytes";
import { makeEpochProof, type EpochProof } from "@/lib/e2ee/epoch-proof";
import { randomBytes } from "@/lib/e2ee/hash";
import { generateIdentityKeyPair, importSigningKey } from "@/lib/e2ee/identity";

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

async function signedProof(input: {
  creatorId: string;
  groupId: string;
  creatorGeneration: number;
  epoch?: number;
}): Promise<EpochProof> {
  const identity = await generateIdentityKeyPair();
  return makeEpochProof({
    groupId: input.groupId,
    epoch: input.epoch ?? 1,
    creatorId: input.creatorId,
    creatorGeneration: input.creatorGeneration,
    raw: randomBytes(32),
    signingKey: await importSigningKey(identity.privatePkcs8),
  });
}

function wireProof(proof: EpochProof): Record<string, string | number> {
  return {
    p_commitment: toPgBytea(proof.commitment),
    p_signature: toPgBytea(proof.signature),
    p_creator_generation: proof.creatorGeneration,
  };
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
  expense_id: string | null;
  settlement_id: string | null;
};

async function structuralEvents(groupId: string): Promise<StructuralEvent[]> {
  const result = await withPg((db) =>
    db.query<StructuralEvent>(
      "select id::text as id, kind, actor_id, subject_user_id, payload, expense_id, settlement_id " +
        "from public.group_events where group_id = $1 order by id",
      [groupId],
    ),
  );
  return result.rows;
}

async function committedGroup(creator: TestUser, members: readonly TestUser[] = []): Promise<string> {
  const generation = await registerTestKeys(creator);
  const groupId = crypto.randomUUID();
  await rpcOk(authenticateAs(creator), "create_group", {
    p_group_id: groupId,
    p_name: "Comprometido",
    p_member_ids: members.map((member) => member.id),
    p_wraps: await testWraps([creator, ...members], [1]),
    ...wireProof(await signedProof({ creatorId: creator.id, groupId, creatorGeneration: generation })),
  });
  return groupId;
}

async function directMessage(actor: TestUser, invitee: TestUser): Promise<string> {
  const generation = await registerTestKeys(actor);
  const groupId = crypto.randomUUID();
  const ack = await rpcOk<{ groupId: string }>(authenticateAs(actor), "get_or_create_dm", {
    p_user_id: invitee.id,
    p_wraps: await testWraps([actor, invitee], [1]),
    p_group_id: groupId,
    ...wireProof(await signedProof({ creatorId: actor.id, groupId, creatorGeneration: generation })),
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

async function guestIdOf(expenseId: string): Promise<string> {
  const result = await withPg((db) =>
    db.query<{ id: string }>(
      "select id from public.guests where expense_id = $1 order by id limit 1",
      [expenseId],
    ),
  );
  const [guest] = result.rows;
  if (guest === undefined) throw new Error(`expense ${expenseId} has no guests`);
  return guest.id;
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

function claimTokenCount(groupId: string): Promise<number> {
  return countRows(
    "select count(*) from guest_credentials.claim_tokens ct join public.guests g on g.id = ct.guest_id " +
      "join public.expenses e on e.id = g.expense_id where e.group_id = $1",
    [groupId],
  );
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

async function keyringArgs(input: KeyringInput): Promise<{ args: Record<string, unknown>; proof: EpochProof }> {
  const { actor, groupId, epoch, wrapped } = input;
  const creatorGeneration = await registerTestKeys(actor);
  const proof = await signedProof({ creatorId: actor.id, groupId, creatorGeneration, epoch });
  const wraps = await testWraps(wrapped, [epoch]);
  return { args: { p_group_id: groupId, p_wraps: wraps, ...wireProof(proof) }, proof };
}

async function initializedGroup(owner: TestUser, invitee: TestUser): Promise<{ groupId: string; proof: EpochProof }> {
  const { groupId } = await createGroup(owner, "Comprometido", [invitee.id]);
  const { args, proof } = await keyringArgs({ actor: owner, groupId, epoch: 1, wrapped: [owner, invitee] });
  await rpcVoid(authenticateAs(owner), "initialize_group_keyring", args);
  return { groupId, proof };
}

async function mixedGroup(owner: TestUser, invitee: TestUser): Promise<{ groupId: string; committed: EpochProof[] }> {
  const wrapped = [owner, invitee];
  const { groupId } = await createGroup(owner, "Mista", [invitee.id]);
  const client = authenticateAs(owner);
  await rpcVoid(client, "initialize_group_keyring", { p_group_id: groupId, p_wraps: await testWraps(wrapped, [1]) });
  const second = await keyringArgs({ actor: owner, groupId, epoch: 2, wrapped });
  await rpcVoid(client, "rotate_group_epoch", { ...second.args, p_expected_epoch: 1 });
  const third = await keyringArgs({ actor: owner, groupId, epoch: 3, wrapped });
  await rpcVoid(client, "rotate_group_epoch", { ...third.args, p_expected_epoch: 2 });
  return { groupId, committed: [second.proof, third.proof] };
}

describe.skipIf(!isIntegrationTestReady)("committed epoch proofs", () => {
  describe("create_group", () => {
    it("stores the creator's proof with the epoch-1 keyring", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const generation = await registerTestKeys(ana);
      const groupId = crypto.randomUUID();
      const proof = await signedProof({ creatorId: ana.id, groupId, creatorGeneration: generation });

      await rpcOk(authenticateAs(ana), "create_group", {
        p_group_id: groupId,
        p_name: "Viagem",
        p_member_ids: [bruno.id],
        p_wraps: await testWraps([ana, bruno], [1]),
        ...wireProof(proof),
      });

      expect(await storedEpoch(groupId)).toEqual({
        commitment: toHex(proof.commitment),
        signature: toHex(proof.signature),
        creator_generation: generation,
        created_by: ana.id,
      });
      const state = await rpcOk<{ epochs: unknown[] }>(authenticateAs(ana), "get_group_keyring_state", {
        p_group_id: groupId,
      });
      expect(state.epochs).toEqual([
        {
          groupId,
          epoch: 1,
          creatorId: ana.id,
          creatorGeneration: generation,
          commitment: toPgBytea(proof.commitment),
          signature: toPgBytea(proof.signature),
        },
      ]);
    });

    it("sets epoch 1 and records the invitation event under the returned id", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const generation = await registerTestKeys(ana);
      const groupId = crypto.randomUUID();
      const ack = await rpcOk<{ groupId: string; eventId: number }>(authenticateAs(ana), "create_group", {
        p_group_id: groupId,
        p_name: "Evento",
        p_member_ids: [bruno.id],
        p_wraps: await testWraps([ana, bruno], [1]),
        ...wireProof(await signedProof({ creatorId: ana.id, groupId, creatorGeneration: generation })),
      });

      expect(await currentEpoch(groupId)).toBe(1);
      expect(await countRows("select count(*) from public.keyring_wraps where group_id = $1", [groupId])).toBe(2);
      expect(await structuralEvents(groupId)).toEqual([
        {
          id: String(ack.eventId),
          kind: "member_invited",
          actor_id: ana.id,
          subject_user_id: bruno.id,
          payload: { userIds: [bruno.id] },
          expense_id: null,
          settlement_id: null,
        },
      ]);
    });

    it("denies anonymous callers", async () => {
      const [ana] = await createTestUsers(1);
      const generation = await registerTestKeys(ana);
      const groupId = crypto.randomUUID();
      const message = await rpcErrorCode(anonClient(), "create_group", {
        p_group_id: groupId,
        p_name: "Anônimo",
        p_member_ids: [],
        p_wraps: [],
        ...wireProof(await signedProof({ creatorId: ana.id, groupId, creatorGeneration: generation })),
      });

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
      const generation = await registerTestKeys(ana);
      const groupId = crypto.randomUUID();
      const code = await rpcErrorCode(authenticateAs(ana), "create_group", {
        p_group_id: groupId,
        p_name: "Forjado",
        p_member_ids: [],
        p_wraps: await testWraps([ana], [1]),
        ...wireProof(await signedProof({ creatorId: ana.id, groupId, creatorGeneration: generation })),
        ...override,
      });

      expect(code).toBe("invalid_argument");
      expect(await groupCount(groupId)).toBe(0);
    });

    it("refuses a creator without an active key generation", async () => {
      const [ana] = await createTestUsers(1);
      const groupId = crypto.randomUUID();
      const code = await rpcErrorCode(authenticateAs(ana), "create_group", {
        p_group_id: groupId,
        p_name: "Sem chave",
        p_member_ids: [],
        p_wraps: [],
        ...wireProof(await signedProof({ creatorId: ana.id, groupId, creatorGeneration: 1 })),
      });

      expect(code).toBe("no_account_keys");
      expect(await groupCount(groupId)).toBe(0);
    });

    it("refuses a proof for a generation other than the active one", async () => {
      const [ana] = await createTestUsers(1);
      const generation = await registerTestKeys(ana);
      const groupId = crypto.randomUUID();
      const code = await rpcErrorCode(authenticateAs(ana), "create_group", {
        p_group_id: groupId,
        p_name: "Geração errada",
        p_member_ids: [],
        p_wraps: await testWraps([ana], [1]),
        ...wireProof(await signedProof({ creatorId: ana.id, groupId, creatorGeneration: generation + 1 })),
      });

      expect(code).toBe("stale_account_key");
      expect(await groupCount(groupId)).toBe(0);
    });

    it("refuses an id that already exists", async () => {
      const [ana] = await createTestUsers(1);
      const groupId = await committedGroup(ana);
      const generation = await registerTestKeys(ana);
      const code = await rpcErrorCode(authenticateAs(ana), "create_group", {
        p_group_id: groupId,
        p_name: "Segundo",
        p_member_ids: [],
        p_wraps: await testWraps([ana], [1]),
        ...wireProof(await signedProof({ creatorId: ana.id, groupId, creatorGeneration: generation })),
      });

      expect(code).toBe("invalid_argument");
    });

    it("rolls the group back when the wraps miss a member", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const generation = await registerTestKeys(ana);
      await registerTestKeys(bruno);
      const groupId = crypto.randomUUID();
      const code = await rpcErrorCode(authenticateAs(ana), "create_group", {
        p_group_id: groupId,
        p_name: "Incompleto",
        p_member_ids: [bruno.id],
        p_wraps: await testWraps([ana], [1]),
        ...wireProof(await signedProof({ creatorId: ana.id, groupId, creatorGeneration: generation })),
      });

      expect(code).toBe("incomplete_wraps");
      expect(await groupCount(groupId)).toBe(0);
    });
  });

  describe("get_or_create_dm", () => {
    it("creates the direct message with the committed epoch-1 keyring", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const generation = await registerTestKeys(ana);
      const groupId = crypto.randomUUID();
      const proof = await signedProof({ creatorId: ana.id, groupId, creatorGeneration: generation });

      const ack = await rpcOk<{ groupId: string; created: boolean }>(authenticateAs(ana), "get_or_create_dm", {
        p_user_id: bruno.id,
        p_wraps: await testWraps([ana, bruno], [1]),
        p_group_id: groupId,
        ...wireProof(proof),
      });

      expect(ack).toMatchObject({ groupId, created: true });
      expect(await storedEpoch(groupId)).toEqual({
        commitment: toHex(proof.commitment),
        signature: toHex(proof.signature),
        creator_generation: generation,
        created_by: ana.id,
      });
    });

    it("sets epoch 1 and records the invitation event under the returned id", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const generation = await registerTestKeys(ana);
      const groupId = crypto.randomUUID();
      const ack = await rpcOk<{ groupId: string; eventId: number; created: boolean }>(
        authenticateAs(ana),
        "get_or_create_dm",
        {
          p_user_id: bruno.id,
          p_wraps: await testWraps([ana, bruno], [1]),
          p_group_id: groupId,
          ...wireProof(await signedProof({ creatorId: ana.id, groupId, creatorGeneration: generation })),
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
          expense_id: null,
          settlement_id: null,
        },
      ]);
    });

    it("returns the existing direct message and ignores the wraps and proof", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const existing = await directMessage(ana, bruno);
      const bogusId = crypto.randomUUID();
      const ack = await rpcOk<{ groupId: string; created: boolean }>(authenticateAs(ana), "get_or_create_dm", {
        p_user_id: bruno.id,
        p_wraps: [],
        p_group_id: bogusId,
        p_commitment: pgBytes(31),
        p_signature: null,
        p_creator_generation: 0,
      });

      expect(ack).toMatchObject({ groupId: existing, created: false });
      expect(await groupCount(bogusId)).toBe(0);
    });

    it("gives racing creators one direct message and the loser sees it as existing", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const generation = await registerTestKeys(ana);
      const candidates = [crypto.randomUUID(), crypto.randomUUID()];
      const wraps = await testWraps([ana, bruno], [1]);
      const acks = await Promise.all(
        candidates.map(async (groupId) =>
          rpcOk<{ groupId: string; created: boolean }>(authenticateAs(ana), "get_or_create_dm", {
            p_user_id: bruno.id,
            p_wraps: wraps,
            p_group_id: groupId,
            ...wireProof(await signedProof({ creatorId: ana.id, groupId, creatorGeneration: generation })),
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

    it("sends a call without proof parameters to the keyed overload, which refuses to create", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const code = await rpcErrorCode(authenticateAs(ana), "get_or_create_dm", {
        p_user_id: bruno.id,
        p_wraps: null,
      });

      expect(code).toBe("keyring_required");
      expect(await directMessageCount(ana, bruno)).toBe(0);
    });

    it("refuses to create without a group id", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const generation = await registerTestKeys(ana);
      const groupId = crypto.randomUUID();
      const code = await rpcErrorCode(authenticateAs(ana), "get_or_create_dm", {
        p_user_id: bruno.id,
        p_wraps: await testWraps([ana, bruno], [1]),
        p_group_id: null,
        ...wireProof(await signedProof({ creatorId: ana.id, groupId, creatorGeneration: generation })),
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
      const generation = await registerTestKeys(ana);
      const groupId = crypto.randomUUID();
      const code = await rpcErrorCode(authenticateAs(ana), "get_or_create_dm", {
        p_user_id: bruno.id,
        p_wraps: await testWraps([ana, bruno], [1]),
        p_group_id: groupId,
        ...wireProof(await signedProof({ creatorId: ana.id, groupId, creatorGeneration: generation })),
        ...override,
      });

      expect(code).toBe("invalid_argument");
      expect(await directMessageCount(ana, bruno)).toBe(0);
    });

    it("refuses a proof for a generation other than the active one", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const generation = await registerTestKeys(ana);
      const groupId = crypto.randomUUID();
      const code = await rpcErrorCode(authenticateAs(ana), "get_or_create_dm", {
        p_user_id: bruno.id,
        p_wraps: await testWraps([ana, bruno], [1]),
        p_group_id: groupId,
        ...wireProof(await signedProof({ creatorId: ana.id, groupId, creatorGeneration: generation + 1 })),
      });

      expect(code).toBe("stale_account_key");
      expect(await directMessageCount(ana, bruno)).toBe(0);
    });

    it("rolls the direct message back when the wraps miss the invitee", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const generation = await registerTestKeys(ana);
      await registerTestKeys(bruno);
      const groupId = crypto.randomUUID();
      const code = await rpcErrorCode(authenticateAs(ana), "get_or_create_dm", {
        p_user_id: bruno.id,
        p_wraps: await testWraps([ana], [1]),
        p_group_id: groupId,
        ...wireProof(await signedProof({ creatorId: ana.id, groupId, creatorGeneration: generation })),
      });

      expect(code).toBe("incomplete_wraps");
      expect(await directMessageCount(ana, bruno)).toBe(0);
    });

    it("refuses a direct message the invitee has opted out of", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const generation = await registerTestKeys(ana);
      await withPg((db) =>
        db.query("insert into public.dm_opt_outs (user_id, other_user_id) values ($1, $2)", [bruno.id, ana.id]),
      );
      const groupId = crypto.randomUUID();
      const code = await rpcErrorCode(authenticateAs(ana), "get_or_create_dm", {
        p_user_id: bruno.id,
        p_wraps: await testWraps([ana, bruno], [1]),
        p_group_id: groupId,
        ...wireProof(await signedProof({ creatorId: ana.id, groupId, creatorGeneration: generation })),
      });

      expect(code).toBe("member_excluded");
      expect(await directMessageCount(ana, bruno)).toBe(0);
    });

    it("denies anonymous callers", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const generation = await registerTestKeys(ana);
      const groupId = crypto.randomUUID();
      const message = await rpcErrorCode(anonClient(), "get_or_create_dm", {
        p_user_id: bruno.id,
        p_wraps: [],
        p_group_id: groupId,
        ...wireProof(await signedProof({ creatorId: ana.id, groupId, creatorGeneration: generation })),
      });

      expect(message).toMatch(/permission denied/i);
      expect(await directMessageCount(ana, bruno)).toBe(0);
    });
  });

  describe("initialize_group_keyring", () => {
    it("stores the creator's proof with the epoch-1 keyring", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const groupId = await createGroupWithMembers(ana, [bruno]);
      const { args, proof } = await keyringArgs({ actor: ana, groupId, epoch: 1, wrapped: [ana, bruno] });

      await rpcVoid(authenticateAs(ana), "initialize_group_keyring", args);

      expect(await groupState(groupId)).toEqual({ current_epoch: 1, rotation_required: false, epochs: 1 });
      expect(await groupProofs(authenticateAs(bruno), groupId)).toEqual([wireOf(proof)]);
    });

    it("refuses a caller outside the group", async () => {
      const [ana, bruno, carla] = await createTestUsers(3);
      const groupId = await createGroupWithMembers(ana, [bruno]);
      const { args } = await keyringArgs({ actor: carla, groupId, epoch: 1, wrapped: [ana, bruno] });

      expect(await rpcErrorCode(authenticateAs(carla), "initialize_group_keyring", args)).toBe("not_a_member");
      expect(await groupState(groupId)).toEqual({ current_epoch: null, rotation_required: false, epochs: 0 });
    });

    it("refuses a group that already has a keyring", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const { groupId } = await initializedGroup(ana, bruno);
      const { args } = await keyringArgs({ actor: ana, groupId, epoch: 1, wrapped: [ana, bruno] });

      expect(await rpcErrorCode(authenticateAs(ana), "initialize_group_keyring", args)).toBe("keyring_exists");
      expect(await groupState(groupId)).toEqual({ current_epoch: 1, rotation_required: false, epochs: 1 });
    });

    it.each([
      { code: "invalid_argument", label: "a null group", override: { p_group_id: null } },
      { code: "invalid_argument", label: "a null commitment", override: { p_commitment: null } },
      { code: "invalid_argument", label: "a 31-byte commitment", override: { p_commitment: pgBytes(31) } },
      { code: "invalid_argument", label: "a 63-byte signature", override: { p_signature: pgBytes(63) } },
      { code: "invalid_argument", label: "creator generation 0", override: { p_creator_generation: 0 } },
      { code: "invalid_argument", label: "wraps that are not an array", override: { p_wraps: {} } },
      { code: "invalid_argument", label: "an empty wraps array", override: { p_wraps: [] } },
      {
        code: "invalid_argument",
        label: "a malformed wrap",
        override: { p_wraps: [{ epoch: 1, recipientId: "nope", recipientGeneration: 1 }] },
      },
      { code: "stale_account_key", label: "a stale creator generation", override: { p_creator_generation: 2 } },
    ])("refuses $label when initializing", async ({ code, override }) => {
      const [ana, bruno] = await createTestUsers(2);
      const groupId = await createGroupWithMembers(ana, [bruno]);
      const { args } = await keyringArgs({ actor: ana, groupId, epoch: 1, wrapped: [ana, bruno] });

      const message = await rpcErrorCode(authenticateAs(ana), "initialize_group_keyring", { ...args, ...override });

      expect(message).toBe(code);
      expect(await groupState(groupId)).toEqual({ current_epoch: null, rotation_required: false, epochs: 0 });
    });

    it("refuses a member without account keys", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const groupId = await createGroupWithMembers(ana, [bruno]);
      const { args } = await keyringArgs({ actor: ana, groupId, epoch: 1, wrapped: [ana] });

      expect(await rpcErrorCode(authenticateAs(ana), "initialize_group_keyring", args)).toBe("recipient_has_no_keys");
      expect(await groupState(groupId)).toEqual({ current_epoch: null, rotation_required: false, epochs: 0 });
    });

    it("refuses wraps that miss a member", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const groupId = await createGroupWithMembers(ana, [bruno]);
      await registerTestKeys(bruno);
      const { args } = await keyringArgs({ actor: ana, groupId, epoch: 1, wrapped: [ana] });

      expect(await rpcErrorCode(authenticateAs(ana), "initialize_group_keyring", args)).toBe("incomplete_wraps");
      expect(await groupState(groupId)).toEqual({ current_epoch: null, rotation_required: false, epochs: 0 });
    });

    it("accepts wraps sealed to a superseded recipient generation", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const groupId = await createGroupWithMembers(ana, [bruno]);
      const { args } = await keyringArgs({ actor: ana, groupId, epoch: 1, wrapped: [ana, bruno] });
      await rekeyUser(bruno);

      await rpcVoid(authenticateAs(ana), "initialize_group_keyring", args);
      expect(await groupState(groupId)).toEqual({ current_epoch: 1, rotation_required: false, epochs: 1 });
    });
  });

  describe("rotate_group_epoch", () => {
    it("stores the next epoch's proof and clears the rotation flag", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const { groupId, proof: first } = await initializedGroup(ana, bruno);
      await execSql("update public.groups set rotation_required_at = now() where id = $1", [groupId]);
      const { args, proof } = await keyringArgs({ actor: ana, groupId, epoch: 2, wrapped: [ana, bruno] });

      const result = await rpcOk<{ epoch: number }>(authenticateAs(ana), "rotate_group_epoch", {
        ...args,
        p_expected_epoch: 1,
      });

      expect(result).toEqual({ epoch: 2 });
      expect(await groupState(groupId)).toEqual({ current_epoch: 2, rotation_required: false, epochs: 2 });
      expect(await groupProofs(authenticateAs(bruno), groupId)).toEqual([wireOf(first), wireOf(proof)]);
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
      { code: "invalid_argument", label: "an empty wraps array", override: { p_wraps: [] } },
      { code: "stale_epoch", label: "a stale expected epoch", override: { p_expected_epoch: 2 } },
      { code: "stale_account_key", label: "a stale creator generation", override: { p_creator_generation: 2 } },
    ])("refuses $label when rotating", async ({ code, override }) => {
      const [ana, bruno] = await createTestUsers(2);
      const { groupId } = await initializedGroup(ana, bruno);
      const { args } = await keyringArgs({ actor: ana, groupId, epoch: 2, wrapped: [ana, bruno] });

      expect(await rotateErrorCode(authenticateAs(ana), { ...args, ...override })).toBe(code);
      expect(await groupState(groupId)).toMatchObject({ current_epoch: 1, epochs: 1 });
    });

    it("refuses rotation of a group without a keyring", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const groupId = await createGroupWithMembers(ana, [bruno]);
      const { args } = await keyringArgs({ actor: ana, groupId, epoch: 2, wrapped: [ana, bruno] });

      expect(await rotateErrorCode(authenticateAs(ana), args)).toBe("stale_epoch");
      expect(await groupState(groupId)).toEqual({ current_epoch: null, rotation_required: false, epochs: 0 });
    });

    it("refuses rotation at the epoch limit", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const { groupId } = await initializedGroup(ana, bruno);
      await execSql("update public.groups set current_epoch = 1000 where id = $1", [groupId]);
      const { args } = await keyringArgs({ actor: ana, groupId, epoch: 1001, wrapped: [ana, bruno] });

      expect(await rotateErrorCode(authenticateAs(ana), { ...args, p_expected_epoch: 1000 })).toBe("epoch_limit");
      expect(await groupState(groupId)).toMatchObject({ current_epoch: 1000, epochs: 1 });
    });

    it("refuses rotation once the daily budget is spent", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const { groupId } = await initializedGroup(ana, bruno);
      await execSql(
        "select public.increment_rate_limit('keyring.rotate', $1, 12, 86400) from generate_series(1, 12)",
        [groupId],
      );
      const { args } = await keyringArgs({ actor: ana, groupId, epoch: 2, wrapped: [ana, bruno] });

      expect(await rotateErrorCode(authenticateAs(ana), args)).toBe("rotate_rate_limited");
      expect(await groupState(groupId)).toMatchObject({ current_epoch: 1, epochs: 1 });
    });

    it("refuses a creator whose account keys were superseded", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const { groupId } = await initializedGroup(ana, bruno);
      const { args } = await keyringArgs({ actor: ana, groupId, epoch: 2, wrapped: [ana, bruno] });
      await execSql("update public.account_keys set superseded_at = now() where user_id = $1", [ana.id]);

      expect(await rotateErrorCode(authenticateAs(ana), args)).toBe("no_account_keys");
    });

    it("refuses a recipient whose account keys were superseded", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const { groupId } = await initializedGroup(ana, bruno);
      await execSql("update public.account_keys set superseded_at = now() where user_id = $1", [bruno.id]);
      const { args } = await keyringArgs({ actor: ana, groupId, epoch: 2, wrapped: [ana] });

      expect(await rotateErrorCode(authenticateAs(ana), args)).toBe("recipient_has_no_keys");
      expect(await groupState(groupId)).toMatchObject({ current_epoch: 1, epochs: 1 });
    });

    it("refuses wraps that miss a member", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const { groupId } = await initializedGroup(ana, bruno);
      const { args } = await keyringArgs({ actor: ana, groupId, epoch: 2, wrapped: [ana] });

      expect(await rotateErrorCode(authenticateAs(ana), args)).toBe("incomplete_wraps");
      expect(await groupState(groupId)).toMatchObject({ current_epoch: 1, epochs: 1 });
    });

    it("refuses wraps sealed to an unregistered recipient generation", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const { groupId } = await initializedGroup(ana, bruno);
      const { args } = await keyringArgs({ actor: ana, groupId, epoch: 2, wrapped: [ana, bruno] });
      const stale = (await testWraps([ana, bruno], [2])).map((wrap) => ({ ...wrap, recipientGeneration: 2 }));

      expect(await rotateErrorCode(authenticateAs(ana), { ...args, p_wraps: stale })).toBe("incomplete_wraps");
      expect(await groupState(groupId)).toMatchObject({ current_epoch: 1, epochs: 1 });
    });

    it("rotates to a registered superseded generation and leaves the active generation pending", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const { groupId } = await initializedGroup(ana, bruno);
      const { args } = await keyringArgs({ actor: ana, groupId, epoch: 2, wrapped: [ana, bruno] });
      await rekeyUser(bruno);

      const client = authenticateAs(ana);
      expect(await rpcOk<{ epoch: number }>(
        client,
        "rotate_group_epoch",
        { ...args, p_expected_epoch: 1 },
      )).toEqual({ epoch: 2 });
      expect(await groupState(groupId)).toMatchObject({ current_epoch: 2, epochs: 2 });
      const state = await rpcOk<{ pending: { groupId: string; userId: string; generation: number }[] }>(
        client,
        "get_my_keyring_state",
        {},
      );
      expect(state.pending).toContainEqual({ groupId, userId: bruno.id, generation: 2 });
    });

    it("deactivates invite links, clears their sealed keyrings, and invalidates guest claim tokens", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const groupId = await createGroupWithMembers(ana, [bruno]);
      const expense = await createExpense(bruno, {
        groupId,
        totalCents: 10000,
        payload: {
          items: [],
          participants: [
            { kind: "user", userId: bruno.id },
            { kind: "guest", displayName: "Cobrador" },
          ],
          shares: [5000, 5000],
          payers: [{ participantIndex: 0, amountCents: 10000 }],
          itemAssignments: null,
        },
      });
      const { args: first } = await keyringArgs({ actor: ana, groupId, epoch: 1, wrapped: [ana, bruno] });
      await rpcVoid(authenticateAs(ana), "initialize_group_keyring", first);
      await rpcVoid(authenticateAs(bruno), "create_guest_claim_token", {
        p_guest_id: await guestIdOf(expense.expenseId),
        p_sealed_keyring: pgBytes(64),
      });
      await rpcVoid(authenticateAs(ana), "create_invite_link", {
        p_group_id: groupId,
        p_sealed_keyring: pgBytes(64),
      });
      expect(await inviteLinkStates(groupId)).toEqual([{ is_active: true, cleared: false }]);
      expect(await claimTokenCount(groupId)).toBe(1);

      const { args: next } = await keyringArgs({ actor: ana, groupId, epoch: 2, wrapped: [ana, bruno] });
      await rpcVoid(authenticateAs(ana), "rotate_group_epoch", { ...next, p_expected_epoch: 1 });
      expect(await inviteLinkStates(groupId)).toEqual([{ is_active: false, cleared: true }]);
      expect(await claimTokenCount(groupId)).toBe(0);
    });
  });

  describe("keyring proof reads", () => {
    it("returns committed proofs in epoch order and omits proof-free epochs", async () => {
      const [ana, bruno, carla] = await createTestUsers(3);
      const { groupId, committed } = await mixedGroup(ana, bruno);

      expect(await groupProofs(authenticateAs(bruno), groupId)).toEqual(committed.map(wireOf));
      const mine = (await rpcOk<{ epochs: WireProof[] }>(authenticateAs(bruno), "get_my_keyring_state", {})).epochs;
      expect(mine).toEqual(committed.map(wireOf));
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
});
