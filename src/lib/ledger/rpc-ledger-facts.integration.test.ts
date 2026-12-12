import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  type AppendVersionResult,
  sha256Hex,
  setupLedgerFactUsers,
  sortedIds,
  versionArgs,
} from "@/lib/ledger/rpc-ledger-facts-test-support";
import {
  settlementArgs,
  type SettlementResult,
  type VoidResult,
} from "@/lib/ledger/rpc-ledger-settlement-test-support";
import { createAcceptedGroupBySql, createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import { expectRpcError, withPg, type TestUser } from "@/test/integration-helpers";
import { hex, rpcOk } from "@/test/e2ee-rpc-test-support";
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

describe.skipIf(!isIntegrationTestReady)("encrypted ledger fact RPCs", () => {
  let alice: TestUser;
  let bruno: TestUser;
  let carla: TestUser;
  let dora: TestUser;
  let aliceClient: SupabaseClient;
  let brunoClient: SupabaseClient;
  let carlaClient: SupabaseClient;

  beforeAll(async () => {
    const users = await setupLedgerFactUsers();
    ({ alice, bruno, carla, dora, aliceClient, brunoClient, carlaClient } = users);
  });

  describe("get_ledger_since", () => {
    it("streams every fact kind in seq order with envelope shapes", async () => {
      const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno], name: "Stream completo" });

      const participants = sortedIds([alice.id, bruno.id]);
      const guestId = randomUUID();
      const contentCt = hex(128);
      const created = await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, { participants, guestIds: [guestId], contentCt }),
      );
      await rpcOk<AppendVersionResult>(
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
      await rpcOk<SettlementResult>(
        brunoClient,
        "append_settlement",
        settlementArgs(groupId, { settlementId, operationId, fromId: bruno.id, toUserId: alice.id }),
      );
      await rpcOk<VoidResult>(aliceClient, "append_settlement_void", {
        p_settlement_id: settlementId,
        p_author_generation: 1,
        p_signature: hex(64),
      });

      await withPg(async (db) => {
        const seq = await db.query<{ seq: string }>(
          "select public.next_ledger_seq($1::uuid)::text as seq",
          [groupId],
        );
        await db.query(
          "update public.ledger_guests set claimed_by = $1, claimed_at = now(), claimed_seq = $2::bigint where id = $3",
          [dora.id, seq.rows[0].seq, guestId],
        );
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
          "guest_claim",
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
      const claimFact = page.facts.find((fact) => fact.kind === "guest_claim");
      expect(claimFact).toMatchObject({ guestId, userId: dora.id });
    });

    it("paginates with hasMore and resumes strictly after the cursor", async () => {
      const groupId = await createAcceptedGroupBySql(alice, [bruno]);
      const participants = sortedIds([alice.id, bruno.id]);
      for (let i = 0; i < 3; i += 1) {
        await rpcOk<AppendVersionResult>(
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
      const groupId = await createAcceptedGroupBySql(alice, [bruno]);
      const invitedGroup = await createKeyedGroup({ owner: alice, accepted: [], invited: [carla], name: "Leitura convidada" });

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
            aliceClient.rpc("get_ledger_since", { p_group_id: groupId, p_after_seq: 0, p_limit: 0 }),
          ),
        ),
      ).resolves.toBe("invalid_argument");
    });
  });
});
