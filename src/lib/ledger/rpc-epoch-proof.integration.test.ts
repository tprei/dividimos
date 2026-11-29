import { describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  authenticateAs,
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

async function signedProof(input: { creatorId: string; groupId: string; creatorGeneration: number }): Promise<EpochProof> {
  const identity = await generateIdentityKeyPair();
  return makeEpochProof({
    groupId: input.groupId,
    epoch: 1,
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
});
