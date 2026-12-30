import { describe, expect, it } from "vitest";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import { createGroupArgs, createTestUsers, withPg } from "@/test/integration-helpers";
import { toPgBytea } from "@/shared/kernel/bytes";
import { randomBytes } from "@/keys/infrastructure/hash";

function pgBytes(length: number): string {
  return toPgBytea(randomBytes(length));
}

async function insertEpoch(input: {
  groupId: string;
  creatorId: string;
  commitment: string | null;
  signature: string | null;
  generation: number | null;
}): Promise<void> {
  await withPg((db) =>
    db.query(
      "insert into public.group_epochs (group_id, epoch, created_by, commitment, signature, creator_generation) " +
        "values ($1, 2, $2, $3, $4, $5)",
      [input.groupId, input.creatorId, input.commitment, input.signature, input.generation],
    ),
  );
}

describe.skipIf(!isIntegrationTestReady)("group_epochs proof columns", () => {
  it("accepts a full proof for a generation the creator holds", async () => {
    const [ana] = await createTestUsers(1);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [] });

    await expect(
      insertEpoch({ groupId, creatorId: ana.id, commitment: pgBytes(32), signature: pgBytes(64), generation: 1 }),
    ).resolves.toBeUndefined();
  });

  it("requires the epoch pointer and proof fields at the column level", async () => {
    const { rows } = await withPg((pg) =>
      pg.query({
        text: `SELECT attname, attnotnull FROM pg_catalog.pg_attribute
             WHERE NOT attisdropped AND (
               (attrelid = 'public.groups'::regclass AND attname = 'current_epoch')
               OR (attrelid = 'public.group_epochs'::regclass
                   AND attname IN ('commitment', 'creator_generation', 'signature'))
             )
             ORDER BY attname COLLATE "C"`,
        rowMode: "array",
      }),
    );
    expect(rows).toEqual([
      ["commitment", true],
      ["creator_generation", true],
      ["current_epoch", true],
      ["signature", true],
    ]);
  });

  it.each([
    {
      label: "short commitment",
      commitment: pgBytes(31),
      signature: pgBytes(64),
      generation: 1,
      error: "group_epochs_commitment_size",
    },
    {
      label: "short signature",
      commitment: pgBytes(32),
      signature: pgBytes(63),
      generation: 1,
      error: "group_epochs_signature_size",
    },
    {
      label: "generation zero",
      commitment: pgBytes(32),
      signature: pgBytes(64),
      generation: 0,
      error: "group_epochs_creator_generation_positive",
    },
    {
      label: "unregistered creator generation",
      commitment: pgBytes(32),
      signature: pgBytes(64),
      generation: 99,
      error: "group_epochs_creator_key_fk",
    },
    {
      label: "missing commitment",
      commitment: null,
      signature: pgBytes(64),
      generation: 1,
      error: /group_epochs_commitment_present|null value in column "commitment"/,
    },
    {
      label: "missing signature in a partial proof",
      commitment: pgBytes(32),
      signature: null,
      generation: 1,
      error: /group_epochs_proof_presence|null value in column "signature"/,
    },
    {
      label: "missing creator generation",
      commitment: pgBytes(32),
      signature: pgBytes(64),
      generation: null,
      error: /group_epochs_creator_generation_present|null value in column "creator_generation"/,
    },
    {
      label: "all-null proof",
      commitment: null,
      signature: null,
      generation: null,
      error: /group_epochs_commitment_present|null value in column "(?:commitment|signature|creator_generation)"/,
    },
  ])("rejects a proposed epoch with $label", async ({ commitment, signature, generation, error }) => {
    const [ana] = await createTestUsers(1);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [] });

    await expect(insertEpoch({ groupId, creatorId: ana.id, commitment, signature, generation })).rejects.toThrow(error);
  });
});

const insertGroup =
  "insert into public.groups (id, creator_id, current_epoch, kind, profile_ct, profile_epoch, profile_revision, " +
  "profile_create_digest) values ($1, $2, $3, 'group', $4, 1, 1, extensions.digest($4::bytea, 'sha256'))";

describe.skipIf(!isIntegrationTestReady)("ledger group boundary constraints", () => {
  it("validates the ledger boundary constraints and preserves FK actions", async () => {
    const expected = [
      ["public.group_epochs", "group_epochs_commitment_present", "c", true, null, null, false, false],
      ["public.group_epochs", "group_epochs_commitment_size", "c", true, null, null, false, false],
      ["public.group_epochs", "group_epochs_creator_generation_positive", "c", true, null, null, false, false],
      ["public.group_epochs", "group_epochs_creator_generation_present", "c", true, null, null, false, false],
      ["public.group_epochs", "group_epochs_creator_key_fk", "f", true, "public.account_keys", "a", false, false],
      ["public.group_epochs", "group_epochs_proof_presence", "c", true, null, null, false, false],
      ["public.group_epochs", "group_epochs_signature_present", "c", true, null, null, false, false],
      ["public.group_epochs", "group_epochs_signature_size", "c", true, null, null, false, false],
      ["public.groups", "groups_current_epoch_fkey", "f", true, "public.group_epochs", "a", true, true],
      ["public.groups", "groups_current_epoch_present", "c", true, null, null, false, false],
      [
        "public.ledger_membership_facts",
        "ledger_membership_facts_group_id_fkey",
        "f",
        true,
        "public.groups",
        "c",
        false,
        false,
      ],
    ];
    const { rows } = await withPg((pg) =>
      pg.query({
        text: `
        SELECT src_ns.nspname || '.' || src.relname, c.conname, c.contype::text, c.convalidated,
               dst_ns.nspname || '.' || dst.relname, CASE WHEN c.contype = 'f' THEN c.confdeltype::text END,
               c.condeferrable, c.condeferred
        FROM pg_catalog.pg_constraint c
        JOIN pg_catalog.pg_class src ON src.oid = c.conrelid
        JOIN pg_catalog.pg_namespace src_ns ON src_ns.oid = src.relnamespace
        LEFT JOIN pg_catalog.pg_class dst ON dst.oid = c.confrelid
        LEFT JOIN pg_catalog.pg_namespace dst_ns ON dst_ns.oid = dst.relnamespace
        WHERE c.conrelid IN ('public.group_epochs'::regclass, 'public.groups'::regclass,
                             'public.ledger_membership_facts'::regclass)
          AND c.conname::text = ANY($1::text[])
        ORDER BY c.conname::text COLLATE "C"
      `,
        values: [expected.map(([, name]) => name)],
        rowMode: "array",
      }),
    );
    expect(rows).toEqual(expected);
  });

  it("checks the group's current epoch at commit", async () => {
    const [ana] = await createTestUsers(1);
    const proposal = await createGroupArgs(ana, "Epoch boundary");
    const groupId = proposal.p_group_id;

    await withPg(async (db) => {
      await db.query("begin");
      await db.query(insertGroup, [groupId, ana.id, 1, proposal.p_profile_ct]);
      await db.query(
        `insert into public.group_epochs (group_id, epoch, created_by, commitment, signature, creator_generation)
         values ($1, 1, $2, $3, $4, $5)`,
        [groupId, ana.id, proposal.p_commitment, proposal.p_signature, proposal.p_creator_generation],
      );
      await db.query("commit");

      await db.query("begin");
      await db.query("update public.groups set current_epoch = 2 where id = $1", [groupId]);
      await expect(db.query("commit")).rejects.toMatchObject({
        code: "23503",
        constraint: "groups_current_epoch_fkey",
      });

      const { rows } = await db.query<{ id: string; current_epoch: number }>(
        "select id, current_epoch from public.groups where id = $1",
        [groupId],
      );
      expect(rows).toEqual([{ id: groupId, current_epoch: 1 }]);
    });
  });

  it("refuses a new group with a null current epoch", async () => {
    const [ana] = await createTestUsers(1);
    await withPg(async (db) => {
      await expect(db.query(insertGroup, [crypto.randomUUID(), ana.id, null, pgBytes(64)])).rejects.toThrow(
        /groups_current_epoch_present|null value in column "current_epoch"/,
      );
    });
  });

  it("refuses a membership fact for a missing group", async () => {
    const [ana] = await createTestUsers(1);
    await withPg(async (db) => {
      await expect(
        db.query(
          "insert into public.ledger_membership_facts (group_id, seq, user_id, change) values ($1, 1, $2, 'accepted')",
          [crypto.randomUUID(), ana.id],
        ),
      ).rejects.toMatchObject({ code: "23503", constraint: "ledger_membership_facts_group_id_fkey" });
    });
  });
});
