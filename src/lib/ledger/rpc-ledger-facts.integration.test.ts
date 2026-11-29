import { createHash, randomBytes, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  authenticateAs,
  createAcceptedGroupBySql,
  createGroup,
  createTestUsers,
  expectRpcError,
  resetRateLimit,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";

type RpcResult<T> = { data: T | null; error: { message: string } | null };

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

const hex = (bytes: number) => `\\x${randomBytes(bytes).toString("hex")}`;
const ZERO_PREV_HASH = "\\x" + "00".repeat(32);

function sha256Hex(wireBytea: string): string {
  const raw = Buffer.from(wireBytea.replace(/^\\x/, ""), "hex");
  return `\\x${createHash("sha256").update(raw).digest("hex")}`;
}

function sortedIds(ids: string[]): string[] {
  return [...ids].sort();
}

async function registerAccountKeys(users: TestUser[]): Promise<void> {
  await Promise.all(
    users.map((user) =>
      rpcOk(authenticateAs(user), "register_account_keys", {
        p_identity_public_key: hex(32),
        p_encryption_public_key: hex(32),
        p_endorsement: null,
        p_device_label: "Celular do teste",
      }),
    ),
  );
}

async function initializeKeyring(
  creator: TestUser,
  groupId: string,
  members: TestUser[],
): Promise<void> {
  const wraps = members.map((member) => ({
    epoch: 1,
    recipientId: member.id,
    recipientGeneration: 1,
    sealed: hex(48),
  }));
  await rpcOk(authenticateAs(creator), "initialize_group_keyring", {
    p_group_id: groupId,
    p_wraps: wraps,
  });
}

async function setupEncryptedGroup(creator: TestUser, members: TestUser[]): Promise<string> {
  const groupId = await createAcceptedGroupBySql(creator, members);
  await initializeKeyring(creator, groupId, [creator, ...members]);
  return groupId;
}

interface AppendVersionResult {
  expenseId: string;
  versionNo: number;
  ledgerVersion: number;
  eventId: number | null;
}

function versionArgs(
  groupId: string,
  input: {
    expenseId?: string;
    clientId?: string;
    versionNo?: number;
    expected?: number | null;
    participants?: string[];
    lifecycle?: "active" | "deleted";
    guestIds?: string[];
    receiptDigest?: string | null;
    moneyCt?: string;
    contentCt?: string;
    prevHash?: string;
    versionHash?: string;
    epoch?: number;
    generation?: number;
    schemaVersion?: number;
  } = {},
): Record<string, unknown> {
  const expected = input.expected === undefined ? null : input.expected;
  return {
    p_group_id: groupId,
    p_expense_id: input.expenseId ?? randomUUID(),
    p_client_id: input.clientId ?? randomUUID(),
    p_version_no: input.versionNo ?? 1,
    p_expected_version_no: expected,
    p_epoch: input.epoch ?? 1,
    p_author_generation: input.generation ?? 1,
    p_schema_version: input.schemaVersion ?? 1,
    p_lifecycle: input.lifecycle ?? "active",
    p_participant_user_ids: input.participants ?? [],
    p_money_ct: input.moneyCt ?? hex(64),
    p_content_ct: input.contentCt ?? hex(128),
    p_prev_hash: input.prevHash ?? ZERO_PREV_HASH,
    p_signature: hex(64),
    p_version_hash: input.versionHash ?? hex(32),
    p_receipt_digest: input.receiptDigest ?? null,
    p_guest_ids: input.guestIds ?? [],
  };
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
    [alice, bruno, carla, dora] = await createTestUsers(4);
    aliceClient = authenticateAs(alice);
    brunoClient = authenticateAs(bruno);
    carlaClient = authenticateAs(carla);
    await Promise.all(
      [alice, bruno, carla, dora].map((user) => resetRateLimit("account_keys.register", user.id)),
    );
    await registerAccountKeys([alice, bruno, carla, dora]);
  });

  describe("append_expense_version", () => {
    it("creates version 1 with a server-computed content hash, seq and event", async () => {
      const groupId = await setupEncryptedGroup(alice, [bruno]);
      const contentCt = hex(128);
      const versionHash = hex(32);

      const result = await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, {
          participants: sortedIds([alice.id, bruno.id]),
          contentCt,
          versionHash,
        }),
      );

      expect(result.expenseId).toBeDefined();
      expect(result.versionNo).toBe(1);
      expect(result.eventId).not.toBeNull();
      expect(result.ledgerVersion).toBeGreaterThan(0);

      const rows = await withPg(async (db) => {
        const expenses = await db.query<{ status: string; current_version_no: number; creator_id: string }>(
          "select status::text, current_version_no, creator_id from public.ledger_expenses where id = $1",
          [result.expenseId],
        );
        const versions = await db.query<{ seq: string; content_hash: string; group_version: string }>(
          "select v.seq::text, v.content_hash::text, g.ledger_version::text as group_version " +
            "from public.ledger_expense_versions v join public.groups g on g.id = v.group_id " +
            "where v.expense_id = $1 and v.version_no = 1",
          [result.expenseId],
        );
        const events = await db.query<{ kind: string; ledger_expense_id: string; payload: unknown }>(
          "select kind::text, ledger_expense_id::text, payload from public.group_events where group_id = $1 order by id desc limit 1",
          [groupId],
        );
        return { expenses: expenses.rows, versions: versions.rows, events: events.rows };
      });

      expect(rows.expenses[0]).toMatchObject({ status: "active", current_version_no: 1, creator_id: alice.id });
      expect(rows.versions[0].seq).toBe(result.ledgerVersion.toString());
      expect(rows.versions[0].group_version).toBe(result.ledgerVersion.toString());
      expect(rows.versions[0].content_hash).toBe(sha256Hex(contentCt));
      expect(rows.events[0]).toMatchObject({ kind: "expense_created", ledger_expense_id: result.expenseId, payload: {} });
    });

    it("appends the next version from a participant and emits expense_edited", async () => {
      const groupId = await setupEncryptedGroup(alice, [bruno]);
      const created = await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, { participants: sortedIds([alice.id, bruno.id]) }),
      );

      const second = await rpcOk<AppendVersionResult>(
        brunoClient,
        "append_expense_version",
        versionArgs(groupId, {
          expenseId: created.expenseId,
          versionNo: 2,
          expected: 1,
          participants: sortedIds([alice.id, bruno.id]),
          prevHash: ZERO_PREV_HASH,
        }),
      );

      expect(second.versionNo).toBe(2);
      expect(second.ledgerVersion).toBeGreaterThan(created.ledgerVersion);

      const rows = await withPg(async (db) =>
        (
          await db.query<{ kind: string; current_version_no: number }>(
            "select e.kind::text, x.current_version_no from " +
              "(select current_version_no from public.ledger_expenses where id = $1) x, " +
              "lateral (select kind from public.group_events where group_id = $2 order by id desc limit 1) e",
            [created.expenseId, groupId],
          )
        ).rows,
      );
      expect(rows[0]).toMatchObject({ kind: "expense_edited", current_version_no: 2 });
    });

    it("mirrors delete and restore lifecycle through versions and events", async () => {
      const groupId = await setupEncryptedGroup(alice, [bruno]);
      const created = await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, { participants: sortedIds([alice.id, bruno.id]) }),
      );

      await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, {
          expenseId: created.expenseId,
          versionNo: 2,
          expected: 1,
          lifecycle: "deleted",
          participants: sortedIds([alice.id, bruno.id]),
        }),
      );

      const deleted = await withPg(async (db) =>
        (
          await db.query<{ status: string; deleted_at: string | null }>(
            "select status::text, deleted_at::text from public.ledger_expenses where id = $1",
            [created.expenseId],
          )
        ).rows,
      );
      expect(deleted[0].status).toBe("deleted");
      expect(deleted[0].deleted_at).not.toBeNull();

      const restored = await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, {
          expenseId: created.expenseId,
          versionNo: 3,
          expected: 2,
          lifecycle: "active",
          participants: sortedIds([alice.id, bruno.id]),
        }),
      );
      expect(restored.versionNo).toBe(3);

      const kinds = await withPg(async (db) =>
        (
          await db.query<{ kinds: string[] }>(
            "select array_agg(kind::text order by id) as kinds from (select kind, id from public.group_events where group_id = $1 order by id desc limit 3) e",
            [groupId],
          )
        ).rows,
      );
      expect(kinds[0].kinds).toEqual(["expense_created", "expense_deleted", "expense_restored"]);
    });

    it("denies non-members and invited-only authors", async () => {
      const groupId = await setupEncryptedGroup(alice, [bruno]);

      await expect(
        expectRpcError(
          Promise.resolve(
            carlaClient.rpc("append_expense_version", versionArgs(groupId, { participants: [alice.id] })),
          ),
        ),
      ).resolves.toBe("not_a_member");

      const { groupId: invitedGroup } = await createGroup(alice, "Só convidado", [bruno.id]);
      await initializeKeyring(alice, invitedGroup, [alice, bruno]);

      await expect(
        expectRpcError(
          Promise.resolve(
            brunoClient.rpc(
              "append_expense_version",
              versionArgs(invitedGroup, { participants: sortedIds([alice.id, bruno.id]) }),
            ),
          ),
        ),
      ).resolves.toBe("not_a_member");
    });

    it("rejects stale epochs, pending rotations and unknown keyrings", async () => {
      const groupId = await setupEncryptedGroup(alice, [bruno]);
      const participants = sortedIds([alice.id, bruno.id]);

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc("append_expense_version", versionArgs(groupId, { participants, epoch: 2 })),
          ),
        ),
      ).resolves.toBe("stale_epoch");

      await withPg(async (db) => {
        await db.query("update public.groups set rotation_required_at = now() where id = $1", [groupId]);
      });
      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc("append_expense_version", versionArgs(groupId, { participants, epoch: 1 })),
          ),
        ),
      ).resolves.toBe("epoch_rotation_required");
      await withPg(async (db) => {
        await db.query("update public.groups set rotation_required_at = null where id = $1", [groupId]);
      });

      const keylessGroup = await createAcceptedGroupBySql(alice, [bruno]);
      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_expense_version",
              versionArgs(keylessGroup, { participants: sortedIds([alice.id, bruno.id]) }),
            ),
          ),
        ),
      ).resolves.toBe("stale_epoch");
    });
  });
});
