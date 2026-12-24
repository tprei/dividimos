import { describe, it, expect, beforeAll } from "vitest";
import { type SupabaseClient } from "@supabase/supabase-js";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import { readFixtureBootstrap, readFixtureMetadata, sendFixtureMessage } from "@/test/chat-fixture";
import type { Database } from "@/shared/backend/database";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  createTestUsers,
  authenticateAs,
  createE2eeActor,
  dmArgs,
  expectRpcError,
  rpcDecoded,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";
import { createKeyedGroup, lunchExpense, payment, splitExpense } from "@/test/e2ee-actor-fixtures";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";

interface ArchiveAck {
  groupId: string;
  archivedAt: string | null;
}

interface MutationAck {
  groupId: string;
  ledgerVersion: number;
  eventId: number | null;
}

async function rpc<T>(
  client: SupabaseClient,
  fn: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  const { data, error } = (await client.rpc(fn, args)) as {
    data: T | null;
    error: { message: string } | null;
  };
  if (error) {
    throw new Error(`RPC ${fn} failed: ${error.message}`);
  }
  return data as T;
}

async function expectError(
  call: PromiseLike<{ error: { message: string } | null }>,
): Promise<string> {
  return expectRpcError(Promise.resolve(call));
}

function metadata(client: SupabaseClient<Database>, groupId: string) {
  return readFixtureMetadata(client, groupId);
}

function netsOf(balances: ReadonlyArray<{ participantId: string; netCents: number }>): Record<string, number> {
  return Object.fromEntries(balances.map((row) => [row.participantId, row.netCents]));
}

describe.skipIf(!isIntegrationTestReady)(
  "group archive RPCs integration tests",
  () => {
    let u1: TestUser;
    let u2: TestUser;
    let u3: TestUser;
    let u4: TestUser;

    let c1: SupabaseClient<Database>;
    let c2: SupabaseClient<Database>;
    let c3: SupabaseClient<Database>;
    let c4: SupabaseClient<Database>;

    beforeAll(async () => {
      const users = await createTestUsers(4);
      [u1, u2, u3, u4] = users;

      c1 = authenticateAs(u1);
      c2 = authenticateAs(u2);
      c3 = authenticateAs(u3);
      c4 = authenticateAs(u4);
    });

    it("archives a zero-balance member per viewer while bootstrap_ledger keeps the group", async () => {
      const groupId = await createKeyedGroup({ owner: u1, accepted: [u2] });

      const ack = await rpc<ArchiveAck>(c2, "archive_group", { p_group_id: groupId });
      expect(ack.groupId).toBe(groupId);
      expect(typeof ack.archivedAt).toBe("string");

      const ownEntry = await metadata(c2, groupId);
      expect(ownEntry.archivedAt).toBe(ack.archivedAt);
      expect(ownEntry.financialHistorySharedAt).toBeNull();
      expect(ownEntry.formerMembers).toEqual([]);

      const otherEntry = await metadata(c1, groupId);
      expect(otherEntry.archivedAt).toBeNull();

      const boot = await readFixtureBootstrap(c2);
      expect(boot.groups.find((entry) => entry.group.id === groupId)?.archivedAt).toBe(ack.archivedAt);
    });

    it("keeps the original archivedAt on repeated archive and clears it on unarchive", async () => {
      const groupId = await createKeyedGroup({ owner: u1, accepted: [u2] });

      const first = await rpc<ArchiveAck>(c2, "archive_group", { p_group_id: groupId });
      const second = await rpc<ArchiveAck>(c2, "archive_group", { p_group_id: groupId });
      expect(second.archivedAt).toBe(first.archivedAt);

      const unarchived = await rpc<ArchiveAck>(c2, "unarchive_group", { p_group_id: groupId });
      expect(unarchived.groupId).toBe(groupId);
      expect(unarchived.archivedAt).toBeNull();

      const entry = await metadata(c2, groupId);
      expect(entry.archivedAt).toBeNull();

      const reArchived = await rpc<ArchiveAck>(c2, "archive_group", { p_group_id: groupId });
      expect(typeof reArchived.archivedAt).toBe("string");
    });

    it("archives DMs like groups", async () => {
      const dm = await rpcDecoded(c1, "get_or_create_dm", await dmArgs(u1, u2.id), decodeMutationAck);

      const ack = await rpc<ArchiveAck>(c1, "archive_group", { p_group_id: dm.groupId });
      expect(typeof ack.archivedAt).toBe("string");

      const entry = await metadata(c1, dm.groupId);
      expect(entry.archivedAt).toBe(ack.archivedAt);
      expect(entry.group.kind).toBe("dm");

      const unarchived = await rpc<ArchiveAck>(c1, "unarchive_group", { p_group_id: dm.groupId });
      expect(unarchived.archivedAt).toBeNull();
    });

    it("denies archive and unarchive to outsiders and pending invitees, and rejects null group ids", async () => {
      const groupId = await createKeyedGroup({ owner: u1, accepted: [u2], invited: [u3], name: "Grupo denegado" });

      const outsiderErr = await expectError(c4.rpc("archive_group", { p_group_id: groupId }));
      expect(outsiderErr).toBe("not_a_member");

      const unarchiveOutsiderErr = await expectError(
        c4.rpc("unarchive_group", { p_group_id: groupId }),
      );
      expect(unarchiveOutsiderErr).toBe("not_a_member");

      const metadataOutsiderErr = await expectError(
        c4.rpc("get_group_ledger_metadata", { p_group_id: groupId, p_chat_version: 1 }),
      );
      expect(metadataOutsiderErr).toBe("not_a_member");

      const inviteeErr = await expectError(c3.rpc("archive_group", { p_group_id: groupId }));
      expect(inviteeErr).toBe("not_a_member");

      const unarchiveInviteeErr = await expectError(
        c3.rpc("unarchive_group", { p_group_id: groupId }),
      );
      expect(unarchiveInviteeErr).toBe("not_a_member");

      const nullArchiveErr = await expectError(
        c1.rpc("archive_group" as never, { p_group_id: null } as never),
      );
      expect(nullArchiveErr).toBe("invalid_argument");

      const nullUnarchiveErr = await expectError(
        c1.rpc("unarchive_group" as never, { p_group_id: null } as never),
      );
      expect(nullUnarchiveErr).toBe("invalid_argument");
    });

    it("keeps members archived when an expense moves their net until they explicitly reopen", async () => {
      const owner = await createE2eeActor(u1);

      const chargedGroupId = await createKeyedGroup({ owner: u1, accepted: [u2, u3] });
      await rpc<ArchiveAck>(c2, "archive_group", { p_group_id: chargedGroupId });
      await owner.createExpense(splitExpense(chargedGroupId, [u1.id, u2.id], [500, 500]));

      const chargedEntry = await metadata(c2, chargedGroupId);
      expect(chargedEntry.archivedAt).not.toBeNull();

      const untouchedGroupId = await createKeyedGroup({ owner: u1, accepted: [u2, u3] });
      await rpc<ArchiveAck>(c2, "archive_group", { p_group_id: untouchedGroupId });
      await owner.createExpense(splitExpense(untouchedGroupId, [u1.id, u3.id], [500, 500]));

      const untouchedEntry = await metadata(c2, untouchedGroupId);
      expect(untouchedEntry.archivedAt).not.toBeNull();

      const reopened = await rpc<ArchiveAck>(c2, "unarchive_group", { p_group_id: chargedGroupId });
      expect(reopened.archivedAt).toBeNull();
      const reopenedEntry = await metadata(c2, chargedGroupId);
      expect(reopenedEntry.archivedAt).toBeNull();
    });

    it("archives a member with open balances and keeps the flag across another member's expense", async () => {
      const [alice, bob] = await createTestUsers(2);
      const groupId = await createKeyedGroup({ owner: alice, accepted: [bob], name: "Arquivo com saldo" });
      const [aliceActor, bobActor] = await Promise.all([
        createE2eeActor(alice),
        createE2eeActor(bob),
      ]);

      await aliceActor.createExpense(lunchExpense(groupId, [alice.id, bob.id]));
      await expectActorsAgree([aliceActor, bobActor], groupId);

      const archiveAck = await rpc<ArchiveAck>(aliceActor.client, "archive_group", {
        p_group_id: groupId,
      });
      expect(typeof archiveAck.archivedAt).toBe("string");

      await bobActor.createExpense(lunchExpense(groupId, [bob.id, alice.id]));
      await expectActorsAgree([aliceActor, bobActor], groupId);

      const { rows } = await withPg(async (pg) =>
        pg.query<{ archived_at: string | null }>(
          "select archived_at::text as archived_at from public.group_members where group_id = $1 and user_id = $2",
          [groupId, alice.id],
        ),
      );
      expect(rows[0]?.archived_at).not.toBeNull();

      const unarchiveAck = await rpc<ArchiveAck>(aliceActor.client, "unarchive_group", {
        p_group_id: groupId,
      });
      expect(unarchiveAck.archivedAt).toBeNull();

      const { rows: reopened } = await withPg(async (pg) =>
        pg.query<{ archived_at: string | null }>(
          "select archived_at::text as archived_at from public.group_members where group_id = $1 and user_id = $2",
          [groupId, alice.id],
        ),
      );
      expect(reopened[0]?.archived_at).toBeNull();
    });

    it("keeps a group archived when a message arrives after the archive", async () => {
      const groupId = await createKeyedGroup({ owner: u1, accepted: [u2] });
      await rpc<ArchiveAck>(c2, "archive_group", { p_group_id: groupId });

      await sendFixtureMessage(u1, { groupId, text: "E aí" });

      const entry = await metadata(c2, groupId);
      expect(entry.archivedAt).not.toBeNull();
    });

    it("serves an invited viewer a null lifecycle entry", async () => {
      const groupId = await createKeyedGroup({ owner: u1, accepted: [], invited: [u2], name: "Grupo convite" });
      const owner = await createE2eeActor(u1);
      await owner.createExpense(splitExpense(groupId, [u1.id], [1000]));

      const entry = await metadata(c2, groupId);
      expect(entry.archivedAt).toBeNull();
      expect(entry.financialHistorySharedAt).toBeNull();
      expect(entry.formerMembers).toEqual([]);
      expect(entry.group.ledgerVersion).toBe(0);
    });

    it("reproduces the production sequence: former-member balances surface, the latch blocks delete, and archive persists across the void", async () => {
      const groupId = await createKeyedGroup({ owner: u1, accepted: [u2, u3] });
      const owner = await createE2eeActor(u1);
      const payer = await createE2eeActor(u3);
      const expense = splitExpense(groupId, [u1.id, u2.id, u3.id], [500, 500, 500]);
      await owner.createExpense(expense);
      const funded = await expectActorsAgree([owner, payer], groupId);
      expect(netsOf(funded.balances)).toEqual({ [u1.id]: 1000, [u2.id]: -500, [u3.id]: -500 });

      await rpc<MutationAck>(c1, "remove_member", { p_group_id: groupId, p_user_id: u2.id });
      await owner.rotate(groupId);

      const moved = splitExpense(groupId, [u1.id, u2.id, u3.id], [500, 300, 500]);
      const edit = {
        groupId,
        expenseId: expense.expenseId,
        expectedVersionNo: 1,
        header: moved.header,
        payload: moved.payload,
      };
      await expect(owner.editExpense(edit)).rejects.toMatchObject({ code: "former_member_balance" });

      const settlement = payment({ groupId, fromId: u3.id, toUserId: u1.id, amountCents: 500 });
      await payer.recordSettlement(settlement);
      const settled = await expectActorsAgree([owner, payer], groupId);
      expect(netsOf(settled.balances)).toEqual({ [u1.id]: 500, [u2.id]: -500 });
      expect(await expectError(c1.rpc("delete_group", { p_group_id: groupId }))).toBe("group_has_history");

      const archiveAck = await rpc<ArchiveAck>(c1, "archive_group", { p_group_id: groupId });
      expect(typeof archiveAck.archivedAt).toBe("string");

      await payer.voidSettlement({ groupId, settlementId: settlement.settlementId });
      const voided = await expectActorsAgree([owner, payer], groupId);
      expect(netsOf(voided.balances)).toEqual({ [u1.id]: 1000, [u2.id]: -500, [u3.id]: -500 });
      expect(voided.settlements.find((record) => record.id === settlement.settlementId)?.voided).toBe(true);

      const entry = await metadata(c1, groupId);
      expect(entry.archivedAt).toBe(archiveAck.archivedAt);
      expect(entry.formerMembers.map((member) => member.id)).toEqual([u2.id]);
      expect(entry.formerMembers[0].handle).toBe(u2.handle);
      expect(entry.formerMembers[0].name).toBe(u2.name);
      expect(entry.financialHistorySharedAt).not.toBeNull();

      const reArchiveAck = await rpc<ArchiveAck>(c1, "archive_group", { p_group_id: groupId });
      expect(reArchiveAck.archivedAt).toBe(archiveAck.archivedAt);
      expect(await expectError(c1.rpc("delete_group", { p_group_id: groupId }))).toBe("group_has_history");

      const finalEntry = await metadata(c1, groupId);
      expect(finalEntry.financialHistorySharedAt).not.toBeNull();
      expect(finalEntry.archivedAt).toBe(archiveAck.archivedAt);
    });

    it("leaves a fresh money-free group deletable with a null financialHistorySharedAt", async () => {
      const groupId = await createKeyedGroup({ owner: u1, accepted: [u2] });

      const entry = await metadata(c1, groupId);
      expect(entry.financialHistorySharedAt).toBeNull();

      const ack = await rpc<{ groupId: string }>(c1, "delete_group", { p_group_id: groupId });
      expect(ack.groupId).toBe(groupId);
    });
  },
);
