import { describe, expect, it } from "vitest";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { createAcceptedGroupBySql, createTestUsers, registerTestKeys, withPg } from "@/test/integration-helpers";
import { toPgBytea } from "@/lib/e2ee/bytes";
import { randomBytes } from "@/lib/e2ee/hash";

function pgBytes(length: number): string {
  return toPgBytea(randomBytes(length));
}

async function insertEpoch(input: {
  groupId: string;
  creatorId: string;
  commitment: string | null;
  signature: string | null;
  generation: number;
}): Promise<void> {
  await withPg((db) =>
    db.query(
      "insert into public.group_epochs (group_id, epoch, created_by, commitment, signature, creator_generation) " +
        "values ($1, 1, $2, $3, $4, $5)",
      [input.groupId, input.creatorId, input.commitment, input.signature, input.generation],
    ),
  );
}

describe.skipIf(!isIntegrationTestReady)("group_epochs proof columns", () => {
  it("accepts a full proof for a generation the creator holds", async () => {
    const [ana] = await createTestUsers(1);
    await registerTestKeys(ana);
    const groupId = await createAcceptedGroupBySql(ana, []);

    await expect(
      insertEpoch({ groupId, creatorId: ana.id, commitment: pgBytes(32), signature: pgBytes(64), generation: 1 }),
    ).resolves.toBeUndefined();
  });

  it.each([
    { constraint: "group_epochs_commitment_size", commitment: pgBytes(31), signature: pgBytes(64), generation: 1 },
    { constraint: "group_epochs_signature_size", commitment: pgBytes(32), signature: pgBytes(63), generation: 1 },
    {
      constraint: "group_epochs_creator_generation_positive",
      commitment: pgBytes(32),
      signature: pgBytes(64),
      generation: 0,
    },
    { constraint: "group_epochs_proof_presence", commitment: pgBytes(32), signature: null, generation: 1 },
    { constraint: "group_epochs_creator_key_fk", commitment: pgBytes(32), signature: pgBytes(64), generation: 99 },
  ])("rejects a row violating $constraint", async ({ constraint, commitment, signature, generation }) => {
    const [ana] = await createTestUsers(1);
    await registerTestKeys(ana);
    const groupId = await createAcceptedGroupBySql(ana, []);

    await expect(insertEpoch({ groupId, creatorId: ana.id, commitment, signature, generation })).rejects.toThrow(
      constraint,
    );
  });
});
