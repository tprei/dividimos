import { describe, expect, it } from "vitest";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { authenticateAs, createGroup, createTestUsers, withPg, type TestUser } from "@/test/integration-helpers";
import { toPgBytea } from "@/lib/e2ee/bytes";
import { randomBytes } from "@/lib/e2ee/hash";

// Current-schema probe until C* fixture closure
const pgBytes = (length: number): string => toPgBytea(randomBytes(length));

type Proof = { commitment: string | null; signature: string | null; generation: number | null };

async function insertEpoch(groupId: string, creatorId: string, epoch: number, proof: Proof): Promise<void> {
  const values = [groupId, epoch, creatorId, proof.commitment, proof.signature, proof.generation];
  await withPg((db) =>
    db.query(
      "insert into public.group_epochs (group_id, epoch, created_by, commitment, signature, creator_generation) values ($1, $2, $3, $4, $5, $6)",
      values,
    ),
  );
}

// Privileged fixture: the owner's generation 1 account key and a signed epoch 1.
async function createKeyedGroup(owner: TestUser): Promise<string> {
  const { groupId } = await createGroup(owner, "Keyed group");
  await withPg((db) =>
    db.query(
      "insert into public.account_keys (user_id, generation, identity_public_key, encryption_public_key, endorsement) values ($1, 1, $2, $3, $4)",
      [owner.id, pgBytes(32), pgBytes(32), pgBytes(64)],
    ),
  );
  await insertEpoch(groupId, owner.id, 1, { commitment: pgBytes(32), signature: pgBytes(64), generation: 1 });
  return groupId;
}

describe.skipIf(!isIntegrationTestReady)("group_epochs proof columns", () => {
  it("accepts a full proof for a generation the creator holds", async () => {
    const [ana] = await createTestUsers(1);
    const groupId = await createKeyedGroup(ana);
    const proof = { commitment: pgBytes(32), signature: pgBytes(64), generation: 1 };
    await expect(insertEpoch(groupId, ana.id, 2, proof)).resolves.toBeUndefined();
  });

  it("requires proof fields at the column level while the epoch pointer stays nullable", async () => {
    const { rows } = await withPg((db) =>
      db.query({
        rowMode: "array",
        text: `SELECT attname, attnotnull FROM pg_attribute WHERE NOT attisdropped
               AND attrelid IN ('public.groups'::regclass, 'public.group_epochs'::regclass)
               AND attname IN ('current_epoch', 'commitment', 'creator_generation', 'signature')
               ORDER BY attname COLLATE "C"`,
      }),
    );
    expect(rows).toEqual([["commitment", true], ["creator_generation", true], ["current_epoch", false], ["signature", true]]);
  });

  it.each([
    { label: "short commitment", commitment: pgBytes(31), signature: pgBytes(64), generation: 1, error: "group_epochs_commitment_size" },
    { label: "short signature", commitment: pgBytes(32), signature: pgBytes(63), generation: 1, error: "group_epochs_signature_size" },
    { label: "generation zero", commitment: pgBytes(32), signature: pgBytes(64), generation: 0, error: "group_epochs_creator_generation_positive" },
    { label: "unregistered creator generation", commitment: pgBytes(32), signature: pgBytes(64), generation: 99, error: "group_epochs_creator_key_fk" },
    { label: "missing commitment", commitment: null, signature: pgBytes(64), generation: 1, error: /group_epochs_commitment_present|null value in column "commitment"/ },
    { label: "missing signature in a partial proof", commitment: pgBytes(32), signature: null, generation: 1, error: /group_epochs_proof_presence|null value in column "signature"/ },
    { label: "missing creator generation", commitment: pgBytes(32), signature: pgBytes(64), generation: null, error: /group_epochs_creator_generation_present|null value in column "creator_generation"/ },
    { label: "all-null proof", commitment: null, signature: null, generation: null, error: /null value in column "(?:commitment|signature|creator_generation)"/ },
  ])("rejects a proposed epoch with $label", async ({ commitment, signature, generation, error }) => {
    const [ana] = await createTestUsers(1);
    const groupId = await createKeyedGroup(ana);
    await expect(insertEpoch(groupId, ana.id, 2, { commitment, signature, generation })).rejects.toThrow(error);
  });

  it.each(["anon", "authenticated"])("denies %s writes to group_epochs over PostgREST", async (role) => {
    const [ana] = await createTestUsers(1);
    const groupId = await createKeyedGroup(ana);
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
    const bearer = role === "anon" ? anonKey : ana.accessToken!;
    const response = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/group_epochs`, {
      method: "POST",
      headers: { apikey: anonKey, Authorization: `Bearer ${bearer}`, "Content-Type": "application/json" },
      body: JSON.stringify({ group_id: groupId, epoch: 2, created_by: ana.id, commitment: pgBytes(32), signature: pgBytes(64), creator_generation: 1 }),
    });
    await expect(response.json()).resolves.toMatchObject({ code: "42501" });
  });
});

describe.skipIf(!isIntegrationTestReady)("ledger group boundary constraints", () => {
  it("validates the ledger boundary constraints and preserves FK actions", async () => {
    const check = (name: string) => [`group_epochs_${name}`, "c", true, null, null, false, false];
    const expected = [
      check("commitment_present"),
      check("commitment_size"),
      check("creator_generation_positive"),
      check("creator_generation_present"),
      ["group_epochs_creator_key_fk", "f", true, "account_keys", "a", false, false],
      check("proof_presence"),
      check("signature_present"),
      check("signature_size"),
    ];
    const { rows } = await withPg((db) =>
      db.query({
        rowMode: "array",
        text: `SELECT c.conname, c.contype::text, c.convalidated,
                 CASE WHEN c.contype = 'f' THEN c.confrelid::regclass::text END,
                 CASE WHEN c.contype = 'f' THEN c.confdeltype::text END, c.condeferrable, c.condeferred
               FROM pg_constraint c
               WHERE c.conrelid = 'public.group_epochs'::regclass AND c.conname::text = ANY($1::text[])
               ORDER BY c.conname::text COLLATE "C"`,
        values: [expected.map(([name]) => name)],
      }),
    );
    expect(rows).toEqual(expected);
  });

  it("creates groups and direct messages with a NULL current epoch", async () => {
    const [ana, bea] = await createTestUsers(2);
    const { groupId } = await createGroup(ana, "Null epoch");
    const { data, error } = await authenticateAs(ana).rpc("get_or_create_dm", { p_user_id: bea.id });
    expect(error).toBeNull();
    if (typeof data !== "object" || data === null || !("groupId" in data) || typeof data.groupId !== "string") {
      throw new Error(`get_or_create_dm returned no groupId: ${JSON.stringify(data)}`);
    }
    const dmId = data.groupId;
    const { rows } = await withPg((db) =>
      db.query<{ current_epoch: number | null }>(
        "select current_epoch from public.groups where id = any($1::uuid[])",
        [[groupId, dmId]],
      ),
    );
    expect(rows).toEqual([{ current_epoch: null }, { current_epoch: null }]);
  });
});
