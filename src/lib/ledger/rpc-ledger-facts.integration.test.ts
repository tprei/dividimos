import { createHash, randomBytes, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { toPgBytea, utf8 } from "@/lib/e2ee/bytes";
import { makeEpochProof } from "@/lib/e2ee/epoch-proof";
import { generateEncryptionKeyPair, hpkeSeal } from "@/lib/e2ee/hpke";
import { type KeyPairBytes, generateIdentityKeyPair, importSigningKey } from "@/lib/e2ee/identity";
import { KEYRING_WRAP_INFO, keyringWrapAad } from "@/lib/e2ee/labels";
import { hex, rpcOk } from "@/test/e2ee-rpc-test-support";
import {
  acceptInvitation,
  authenticateAs,
  createGroup,
  createTestUsers,
  expectRpcError,
  type TestUser,
} from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";

interface LedgerFact {
  kind: string;
  seq: number;
  [key: string]: unknown;
}

interface LedgerPage {
  facts: LedgerFact[];
  ledgerVersion: number;
  hasMore: boolean;
}

interface KeyedUser extends TestUser {
  generation: number;
  identity: KeyPairBytes;
  encryption: KeyPairBytes;
}

const ZERO_PREV_HASH = "\\x" + "00".repeat(32);

function sha256Hex(wireBytea: string): string {
  const raw = Buffer.from(wireBytea.replace(/^\\x/, ""), "hex");
  return `\\x${createHash("sha256").update(raw).digest("hex")}`;
}

// Real identity and encryption keys: the epoch proof is signed and wraps are sealed to them.
async function registerKeyedUser(user: TestUser): Promise<KeyedUser> {
  const identity = await generateIdentityKeyPair();
  const encryption = await generateEncryptionKeyPair();
  const { generation } = await rpcOk<{ generation: number }>(
    authenticateAs(user),
    "register_account_keys",
    {
      p_identity_public_key: toPgBytea(identity.publicRaw),
      p_encryption_public_key: toPgBytea(encryption.publicRaw),
      p_device_label: "Principal",
    },
  );
  return { ...user, generation, identity, encryption };
}

// initialize_group_keyring rejects a keyring that lacks a wrap for any invited or accepted member.
async function createKeyedGroup(input: {
  owner: KeyedUser;
  accepted?: KeyedUser[];
  invited?: KeyedUser[];
  name: string;
}): Promise<string> {
  const { owner, accepted = [], invited = [], name } = input;
  const { groupId } = await createGroup(owner, name, [...accepted, ...invited].map((u) => u.id));
  for (const user of accepted) {
    await acceptInvitation(user, groupId);
  }

  const raw = randomBytes(32);
  const proof = await makeEpochProof({
    groupId,
    epoch: 1,
    creatorId: owner.id,
    creatorGeneration: owner.generation,
    raw,
    signingKey: await importSigningKey(owner.identity.privatePkcs8),
  });
  const wraps = await Promise.all(
    [owner, ...accepted, ...invited].map(async (member) => ({
      epoch: 1,
      recipientId: member.id,
      recipientGeneration: member.generation,
      sealed: toPgBytea(
        await hpkeSeal({
          recipientPublicRaw: member.encryption.publicRaw,
          info: utf8(KEYRING_WRAP_INFO),
          aad: keyringWrapAad(groupId, 1, member.id, member.generation),
          plaintext: raw,
        }),
      ),
    })),
  );
  await rpcOk(authenticateAs(owner), "initialize_group_keyring", {
    p_group_id: groupId,
    p_wraps: wraps,
    p_commitment: toPgBytea(proof.commitment),
    p_signature: toPgBytea(proof.signature),
    p_creator_generation: proof.creatorGeneration,
  });
  return groupId;
}

function versionArgs(
  groupId: string,
  input: {
    expenseId?: string;
    versionNo?: number;
    expected?: number;
    lifecycle?: "active" | "deleted";
    participants?: string[];
    guestIds?: string[];
    contentCt?: string;
  } = {},
): Record<string, unknown> {
  return {
    p_group_id: groupId,
    p_expense_id: input.expenseId ?? randomUUID(),
    p_client_id: randomUUID(),
    p_version_no: input.versionNo ?? 1,
    p_expected_version_no: input.expected ?? null,
    p_epoch: 1,
    p_author_generation: 1,
    p_schema_version: 1,
    p_lifecycle: input.lifecycle ?? "active",
    p_participant_user_ids: input.participants ?? [],
    p_money_ct: hex(64),
    p_content_ct: input.contentCt ?? hex(128),
    p_prev_hash: ZERO_PREV_HASH,
    p_signature: hex(64),
    p_version_hash: hex(32),
    p_receipt_digest: null,
    p_guest_ids: input.guestIds ?? [],
  };
}

describe.skipIf(!isIntegrationTestReady)("encrypted ledger fact RPCs", () => {
  let alice: KeyedUser;
  let bruno: KeyedUser;
  let carla: KeyedUser;
  let aliceClient: SupabaseClient;
  let brunoClient: SupabaseClient;
  let carlaClient: SupabaseClient;

  beforeAll(async () => {
    const users = await createTestUsers(3);
    [alice, bruno, carla] = await Promise.all(users.map(registerKeyedUser));
    aliceClient = authenticateAs(alice);
    brunoClient = authenticateAs(bruno);
    carlaClient = authenticateAs(carla);
  });

  describe("get_ledger_since", () => {
    it("streams membership, expense, settlement and void facts in seq order", async () => {
      const groupId = await createKeyedGroup({
        owner: alice,
        accepted: [bruno],
        name: "Stream completo",
      });

      const participants = [alice.id, bruno.id].sort();
      const guestId = randomUUID();
      const contentCt = hex(128);
      const created = await rpcOk<{ expenseId: string }>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, { participants, guestIds: [guestId], contentCt }),
      );
      await rpcOk(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, {
          expenseId: created.expenseId,
          versionNo: 2,
          expected: 1,
          lifecycle: "deleted",
          participants,
        }),
      );
      const operationId = randomUUID();
      const settlementId = randomUUID();
      await rpcOk(brunoClient, "append_settlement", {
        p_group_id: groupId,
        p_settlement_id: settlementId,
        p_operation_id: operationId,
        p_from_kind: "user",
        p_from_id: bruno.id,
        p_to_user_id: alice.id,
        p_epoch: 1,
        p_author_generation: 1,
        p_schema_version: 1,
        p_money_ct: hex(32),
        p_signature: hex(64),
        p_allow_overpay: false,
      });
      await rpcOk(aliceClient, "append_settlement_void", {
        p_settlement_id: settlementId,
        p_author_generation: 1,
        p_signature: hex(64),
      });

      const page = await rpcOk<LedgerPage>(aliceClient, "get_ledger_since", {
        p_group_id: groupId,
        p_after_seq: 0,
        p_limit: 500,
      });

      const seqs = page.facts.map((fact) => fact.seq);
      expect(seqs.length).toBeGreaterThan(6);
      expect([...seqs].sort((a, b) => a - b)).toEqual(seqs);
      expect(seqs[0]).toBeGreaterThan(0);
      expect(page.hasMore).toBe(false);
      expect(page.ledgerVersion).toBeGreaterThanOrEqual(seqs[seqs.length - 1]);

      const kinds = page.facts.map((fact) => fact.kind).sort();
      expect(kinds).toEqual(
        [
          "expense_version",
          "expense_version",
          "membership",
          "membership",
          "membership",
          "settlement",
          "settlement_void",
        ].sort(),
      );

      const versionFacts = page.facts.filter((fact) => fact.kind === "expense_version");
      const firstVersion = versionFacts[0];
      expect(Object.keys(firstVersion).sort()).toEqual(
        [
          "authorGeneration",
          "authorId",
          "contentHash",
          "createdAt",
          "epoch",
          "expenseId",
          "groupId",
          "guestIds",
          "kind",
          "lifecycle",
          "moneyCt",
          "participantUserIds",
          "prevHash",
          "schemaVersion",
          "seq",
          "signature",
          "versionNo",
        ].sort(),
      );
      expect(firstVersion.contentHash).toBe(sha256Hex(contentCt));
      expect(firstVersion.moneyCt).toMatch(/^\\x[0-9a-f]+$/);
      expect(firstVersion.contentCt).toBeUndefined();
      expect(firstVersion.versionNo).toBe(1);
      expect(firstVersion.lifecycle).toBe("active");
      expect(firstVersion.participantUserIds).toEqual(participants);
      expect(firstVersion.guestIds).toEqual([guestId]);

      const membershipFacts = page.facts.filter((fact) => fact.kind === "membership");
      const changes = membershipFacts.map((fact) => [fact.userId, fact.change]);
      expect(changes).toContainEqual([alice.id, "accepted"]);
      expect(changes).toContainEqual([bruno.id, "invited"]);
      expect(changes).toContainEqual([bruno.id, "accepted"]);

      const voidFact = page.facts.find((fact) => fact.kind === "settlement_void");
      expect(voidFact).toMatchObject({ settlementId, authorId: alice.id });
      const settlementFact = page.facts.find((fact) => fact.kind === "settlement");
      expect(settlementFact).toMatchObject({
        settlementId,
        operationId,
        fromKind: "user",
        fromId: bruno.id,
        toUserId: alice.id,
      });
    });

    it("paginates with hasMore and resumes strictly after the cursor", async () => {
      const groupId = await createKeyedGroup({
        owner: alice,
        accepted: [bruno],
        name: "Paginação",
      });
      const participants = [alice.id, bruno.id].sort();
      for (let i = 0; i < 3; i += 1) {
        await rpcOk(
          aliceClient,
          "append_expense_version",
          versionArgs(groupId, { participants }),
        );
      }

      const full = await rpcOk<LedgerPage>(aliceClient, "get_ledger_since", {
        p_group_id: groupId,
        p_after_seq: 0,
        p_limit: 500,
      });

      let after = 0;
      const collected: LedgerFact[] = [];
      let hasMore = true;
      while (hasMore) {
        const page = await rpcOk<LedgerPage>(aliceClient, "get_ledger_since", {
          p_group_id: groupId,
          p_after_seq: after,
          p_limit: 2,
        });
        expect(page.facts.length).toBeLessThanOrEqual(2);
        collected.push(...page.facts);
        hasMore = page.hasMore;
        if (hasMore) {
          after = page.facts[page.facts.length - 1].seq;
        }
      }

      expect(collected.map((fact) => fact.seq)).toEqual(full.facts.map((fact) => fact.seq));
      const seqs = collected.map((fact) => fact.seq);
      expect([...seqs].sort((a, b) => a - b)).toEqual(seqs);
    });

    it("denies outsiders and accepts invited readers", async () => {
      const groupId = await createKeyedGroup({
        owner: alice,
        accepted: [bruno],
        name: "Grupo privado",
      });
      const invitedGroup = await createKeyedGroup({
        owner: alice,
        invited: [carla],
        name: "Leitura convidada",
      });

      await expect(
        expectRpcError(
          Promise.resolve(
            carlaClient.rpc("get_ledger_since", { p_group_id: groupId, p_after_seq: 0 }),
          ),
        ),
      ).resolves.toBe("not_a_member");

      const invitedPage = await rpcOk<LedgerPage>(carlaClient, "get_ledger_since", {
        p_group_id: invitedGroup,
        p_after_seq: 0,
      });
      expect(invitedPage.facts.length).toBeGreaterThan(0);

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc("get_ledger_since", {
              p_group_id: groupId,
              p_after_seq: 0,
              p_limit: 0,
            }),
          ),
        ),
      ).resolves.toBe("invalid_argument");
    });
  });
});
