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

interface SettlementResult {
  settlementId: string;
  ledgerVersion: number;
  eventId: number | null;
}

interface VoidResult {
  ledgerVersion: number;
  eventId: number;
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

function settlementArgs(
  groupId: string,
  input: {
    fromKind?: "user" | "guest";
    fromId: string;
    toUserId: string;
    operationId?: string;
    settlementId?: string;
    epoch?: number;
    generation?: number;
    schemaVersion?: number;
    moneyCt?: string;
    signature?: string;
  },
): Record<string, unknown> {
  return {
    p_group_id: groupId,
    p_settlement_id: input.settlementId ?? randomUUID(),
    p_operation_id: input.operationId ?? randomUUID(),
    p_from_kind: input.fromKind ?? "user",
    p_from_id: input.fromId,
    p_to_user_id: input.toUserId,
    p_epoch: input.epoch ?? 1,
    p_author_generation: input.generation ?? 1,
    p_schema_version: input.schemaVersion ?? 1,
    p_money_ct: input.moneyCt ?? hex(32),
    p_signature: input.signature ?? hex(64),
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

    it("rejects a superseded author generation and unsupported schema versions", async () => {
      const groupId = await setupEncryptedGroup(alice, [bruno]);
      const participants = sortedIds([alice.id, bruno.id]);

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_expense_version",
              versionArgs(groupId, { participants, generation: 7 }),
            ),
          ),
        ),
      ).resolves.toBe("stale_account_key");

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_expense_version",
              versionArgs(groupId, { participants, schemaVersion: 2 }),
            ),
          ),
        ),
      ).resolves.toBe("unsupported_schema");
    });

    it("enforces ciphertext and hash size caps", async () => {
      const groupId = await setupEncryptedGroup(alice, [bruno]);
      const participants = sortedIds([alice.id, bruno.id]);

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_expense_version",
              versionArgs(groupId, { participants, moneyCt: hex(4097) }),
            ),
          ),
        ),
      ).resolves.toBe("invalid_argument");

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_expense_version",
              versionArgs(groupId, { participants, contentCt: hex(65537) }),
            ),
          ),
        ),
      ).resolves.toBe("invalid_argument");

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc("append_expense_version", {
              ...versionArgs(groupId, { participants }),
              p_prev_hash: hex(31),
            }),
          ),
        ),
      ).resolves.toBe("invalid_argument");

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc("append_expense_version", {
              ...versionArgs(groupId, { participants }),
              p_signature: hex(63),
            }),
          ),
        ),
      ).resolves.toBe("invalid_argument");

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc("append_expense_version", {
              ...versionArgs(groupId, { participants }),
              p_version_hash: hex(33),
            }),
          ),
        ),
      ).resolves.toBe("invalid_argument");

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_expense_version",
              versionArgs(groupId, { participants, receiptDigest: hex(31) }),
            ),
          ),
        ),
      ).resolves.toBe("invalid_argument");
    });

    it("requires sorted distinct participant ids within the cap", async () => {
      const groupId = await setupEncryptedGroup(alice, [bruno]);

      const [smaller, larger] = alice.id < bruno.id ? [alice.id, bruno.id] : [bruno.id, alice.id];
      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_expense_version",
              versionArgs(groupId, { participants: [larger, smaller] }),
            ),
          ),
        ),
      ).resolves.toBe("invalid_argument");

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_expense_version",
              versionArgs(groupId, { participants: [alice.id, alice.id] }),
            ),
          ),
        ),
      ).resolves.toBe("invalid_argument");

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc("append_expense_version", versionArgs(groupId, { participants: [] })),
          ),
        ),
      ).resolves.toBe("invalid_argument");

      const fiftyOne = sortedIds(
        Array.from({ length: 51 }, (_, i) =>
          i < 2 ? [alice.id, bruno.id][i] : randomUUID(),
        ),
      );
      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_expense_version",
              versionArgs(groupId, { participants: fiftyOne }),
            ),
          ),
        ),
      ).resolves.toBe("invalid_argument");
    });

    it("rejects participants outside the group membership", async () => {
      const groupId = await setupEncryptedGroup(alice, [bruno]);

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_expense_version",
              versionArgs(groupId, { participants: sortedIds([alice.id, dora.id]) }),
            ),
          ),
        ),
      ).resolves.toBe("participant_not_member");
    });

    it("blocks newly added participants through the contact guard", async () => {
      const groupId = await setupEncryptedGroup(alice, [bruno]);
      await withPg(async (db) => {
        await db.query(
          "insert into public.group_members (group_id, user_id, status, accepted_at) values ($1, $2, 'accepted', now())",
          [groupId, carla.id],
        );
      });
      await rpcOk(carlaClient, "block_user", { p_user_id: alice.id });

      const created = await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, { participants: sortedIds([alice.id, bruno.id]) }),
      );

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_expense_version",
              versionArgs(groupId, {
                expenseId: created.expenseId,
                versionNo: 2,
                expected: 1,
                participants: sortedIds([alice.id, bruno.id, carla.id]),
              }),
            ),
          ),
        ),
      ).resolves.toBe("member_excluded");

      await rpcOk(carlaClient, "unblock_user", { p_user_id: alice.id });
    });

    it("requires the creator inside version 1 participants", async () => {
      const groupId = await setupEncryptedGroup(alice, [bruno]);

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_expense_version",
              versionArgs(groupId, { participants: [bruno.id] }),
            ),
          ),
        ),
      ).resolves.toBe("creator_not_participant");
    });

    it("denies editors who are neither creator nor current participant", async () => {
      const groupId = await setupEncryptedGroup(alice, [bruno]);
      await withPg(async (db) => {
        await db.query(
          "insert into public.group_members (group_id, user_id, status, accepted_at) values ($1, $2, 'accepted', now())",
          [groupId, carla.id],
        );
      });

      const created = await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, { participants: sortedIds([alice.id, bruno.id]) }),
      );

      await expect(
        expectRpcError(
          Promise.resolve(
            carlaClient.rpc(
              "append_expense_version",
              versionArgs(groupId, {
                expenseId: created.expenseId,
                versionNo: 2,
                expected: 1,
                participants: sortedIds([alice.id, bruno.id]),
              }),
            ),
          ),
        ),
      ).resolves.toBe("not_expense_party");
    });

    it("raises stale_version for slot and expectation mismatches", async () => {
      const groupId = await setupEncryptedGroup(alice, [bruno]);
      const participants = sortedIds([alice.id, bruno.id]);
      const created = await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, { participants }),
      );

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_expense_version",
              versionArgs(groupId, {
                expenseId: created.expenseId,
                versionNo: 2,
                expected: 2,
                participants,
              }),
            ),
          ),
        ),
      ).resolves.toBe("stale_version");

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_expense_version",
              versionArgs(groupId, {
                expenseId: created.expenseId,
                versionNo: 3,
                expected: 1,
                participants,
              }),
            ),
          ),
        ),
      ).resolves.toBe("stale_version");

      await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, {
          expenseId: created.expenseId,
          versionNo: 2,
          expected: 1,
          participants,
          versionHash: hex(32),
        }),
      );
      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_expense_version",
              versionArgs(groupId, {
                expenseId: created.expenseId,
                versionNo: 2,
                expected: 1,
                participants,
                versionHash: hex(32),
              }),
            ),
          ),
        ),
      ).resolves.toBe("stale_version");
    });

    it("replays an identical version as a stored ack without a new event", async () => {
      const groupId = await setupEncryptedGroup(alice, [bruno]);
      const participants = sortedIds([alice.id, bruno.id]);
      const expenseId = randomUUID();
      const versionHash = hex(32);

      const base = await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, { expenseId, participants }),
      );

      const first = await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, {
          expenseId: base.expenseId,
          versionNo: 2,
          expected: 1,
          participants,
          versionHash,
        }),
      );
      expect(first.eventId).not.toBeNull();

      const retry = await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, {
          expenseId: base.expenseId,
          versionNo: 2,
          expected: 1,
          participants,
          versionHash,
        }),
      );

      const counts = await withPg(async (db) =>
        (
          await db.query<{ versions: string; events: string }>(
            "select " +
              "(select count(*) from public.ledger_expense_versions where expense_id = $1)::text as versions, " +
              "(select count(*) from public.group_events where group_id = $2)::text as events",
            [base.expenseId, groupId],
          )
        ).rows,
      );
      expect(retry.eventId).toBeNull();
      expect(retry.versionNo).toBe(2);
      expect(counts[0]).toMatchObject({ versions: "2", events: "2" });
    });

    it("acks client id replays and rejects client id reuse across expenses", async () => {
      const groupId = await setupEncryptedGroup(alice, [bruno]);
      const participants = sortedIds([alice.id, bruno.id]);
      const expenseId = randomUUID();
      const clientId = randomUUID();
      const versionHash = hex(32);

      const first = await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, { expenseId, clientId, participants, versionHash }),
      );
      expect(first.eventId).not.toBeNull();

      const replay = await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, { expenseId, clientId, participants, versionHash }),
      );
      expect(replay.eventId).toBeNull();
      expect(replay.expenseId).toBe(expenseId);
      expect(replay.versionNo).toBe(1);

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_expense_version",
              versionArgs(groupId, { clientId, participants }),
            ),
          ),
        ),
      ).resolves.toBe("invalid_argument");
    });

    it("reserves assignment room ids as expense client ids", async () => {
      const groupId = await setupEncryptedGroup(alice, [bruno]);
      const participants = sortedIds([alice.id, bruno.id]);
      const roomId = randomUUID();

      await withPg(async (db) => {
        await db.query(
          "insert into public.assignment_rooms (id, host_user_id, group_target, header) values ($1, $2, '{}', '{}')",
          [roomId, bruno.id],
        );
      });

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_expense_version",
              versionArgs(groupId, { clientId: roomId, participants }),
            ),
          ),
        ),
      ).resolves.toBe("invalid_argument");

      await withPg(async (db) => {
        await db.query(
          "update public.assignment_rooms set status = 'closed', closed_at = now() where id = $1",
          [roomId],
        );
      });

      const allowed = await rpcOk<AppendVersionResult>(
        brunoClient,
        "append_expense_version",
        versionArgs(groupId, { clientId: roomId, participants }),
      );
      expect(allowed.versionNo).toBe(1);
    });

    it("keeps receipt digests unique per creator", async () => {
      const groupId = await setupEncryptedGroup(alice, [bruno]);
      const participants = sortedIds([alice.id, bruno.id]);
      const digest = hex(32);

      await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, { participants, receiptDigest: digest }),
      );

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_expense_version",
              versionArgs(groupId, { participants, receiptDigest: digest }),
            ),
          ),
        ),
      ).resolves.toBe("duplicate_receipt");

      const otherCreator = await rpcOk<AppendVersionResult>(
        brunoClient,
        "append_expense_version",
        versionArgs(groupId, { participants, receiptDigest: digest }),
      );
      expect(otherCreator.versionNo).toBe(1);
    });

    it("maps a restore colliding with an active receipt to duplicate_receipt", async () => {
      const groupId = await setupEncryptedGroup(alice, [bruno]);
      const participants = sortedIds([alice.id, bruno.id]);
      const digest = hex(32);

      const first = await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, { participants, receiptDigest: digest }),
      );
      await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, {
          expenseId: first.expenseId,
          versionNo: 2,
          expected: 1,
          lifecycle: "deleted",
          participants,
        }),
      );
      const second = await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, { participants, receiptDigest: digest }),
      );
      expect(second.versionNo).toBe(1);

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_expense_version",
              versionArgs(groupId, {
                expenseId: first.expenseId,
                versionNo: 3,
                expected: 2,
                lifecycle: "active",
                participants,
              }),
            ),
          ),
        ),
      ).resolves.toBe("duplicate_receipt");

      const states = await withPg(async (db) =>
        (
          await db.query<{ status: string }>(
            "select status::text as status from public.ledger_expenses " +
              "where creator_id = $1 and receipt_digest = $2 order by created_at, id",
            [alice.id, digest],
          )
        ).rows,
      );
      expect(states.map((row) => row.status)).toEqual(["deleted", "active"]);
    });

    it("registers guest ids, rejects cross-group reuse and user-owned ids", async () => {
      const groupId = await setupEncryptedGroup(alice, [bruno]);
      const otherGroup = await setupEncryptedGroup(alice, [bruno]);
      const participants = sortedIds([alice.id, bruno.id]);
      const guestId = randomUUID();

      const created = await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, { participants, guestIds: [guestId] }),
      );

      const guestRows = await withPg(async (db) =>
        (
          await db.query<{ group_id: string; created_in_expense_id: string }>(
            "select group_id::text, created_in_expense_id::text from public.ledger_guests where id = $1",
            [guestId],
          )
        ).rows,
      );
      expect(guestRows[0]).toMatchObject({ group_id: groupId, created_in_expense_id: created.expenseId });

      await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, {
          expenseId: created.expenseId,
          versionNo: 2,
          expected: 1,
          participants,
          guestIds: [guestId],
        }),
      );
      const guestCount = await withPg(async (db) =>
        (
          await db.query<{ count: string }>(
            "select count(*)::text as count from public.ledger_guests where id = $1",
            [guestId],
          )
        ).rows,
      );
      expect(guestCount[0].count).toBe("1");

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_expense_version",
              versionArgs(otherGroup, { participants, guestIds: [guestId] }),
            ),
          ),
        ),
      ).resolves.toBe("invalid_argument");

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_expense_version",
              versionArgs(otherGroup, { participants, guestIds: [bruno.id] }),
            ),
          ),
        ),
      ).resolves.toBe("invalid_argument");
    });

    it("latches shared financial history only when others can see the expense", async () => {
      const soloGroup = await createAcceptedGroupBySql(alice, []);
      await initializeKeyring(alice, soloGroup, [alice]);
      await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(soloGroup, { participants: [alice.id] }),
      );

      const sharedGroup = await setupEncryptedGroup(alice, [bruno]);
      await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(sharedGroup, { participants: sortedIds([alice.id, bruno.id]) }),
      );

      const latches = await withPg(async (db) =>
        (
          await db.query<{ solo: string | null; shared: string | null }>(
            "select " +
              "(select financial_history_shared_at::text from public.groups where id = $1) as solo, " +
              "(select financial_history_shared_at::text from public.groups where id = $2) as shared",
            [soloGroup, sharedGroup],
          )
        ).rows,
      );
      expect(latches[0].solo).toBeNull();
      expect(latches[0].shared).not.toBeNull();
    });
  });

  describe("append_settlement", () => {
    async function setupSettlementGroup(): Promise<{ groupId: string; guestId: string }> {
      const groupId = await setupEncryptedGroup(alice, [bruno, carla]);
      const guestId = randomUUID();
      await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, {
          participants: sortedIds([alice.id, bruno.id]),
          guestIds: [guestId],
        }),
      );
      return { groupId, guestId };
    }

    it("records a settlement between accepted parties", async () => {
      const { groupId } = await setupSettlementGroup();

      const result = await rpcOk<SettlementResult>(
        brunoClient,
        "append_settlement",
        settlementArgs(groupId, { fromId: bruno.id, toUserId: alice.id }),
      );

      expect(result.settlementId).toBeDefined();
      expect(result.eventId).not.toBeNull();

      const rows = await withPg(async (db) =>
        (
          await db.query<{ seq: string; author_id: string; group_version: string; event_kind: string }>(
            "select s.seq::text, s.author_id::text, g.ledger_version::text as group_version, e.kind::text as event_kind " +
              "from public.ledger_settlements s join public.groups g on g.id = s.group_id " +
              "left join lateral (select kind from public.group_events where ledger_settlement_id = s.id) e on true " +
              "where s.id = $1",
            [result.settlementId],
          )
        ).rows,
      );
      expect(rows[0]).toMatchObject({
        seq: result.ledgerVersion.toString(),
        author_id: bruno.id,
        group_version: result.ledgerVersion.toString(),
        event_kind: "settlement_recorded",
      });
    });

    it("lets the creditor settle from an unclaimed guest", async () => {
      const { groupId, guestId } = await setupSettlementGroup();

      const result = await rpcOk<SettlementResult>(
        aliceClient,
        "append_settlement",
        settlementArgs(groupId, { fromKind: "guest", fromId: guestId, toUserId: alice.id }),
      );
      expect(result.settlementId).toBeDefined();

      const row = await withPg(async (db) =>
        (
          await db.query<{ from_kind: string }>(
            "select from_kind::text from public.ledger_settlements where id = $1",
            [result.settlementId],
          )
        ).rows,
      );
      expect(row[0].from_kind).toBe("guest");
    });

    it("denies non-parties and would-be guest debtors", async () => {
      const { groupId, guestId } = await setupSettlementGroup();

      await expect(
        expectRpcError(
          Promise.resolve(
            carlaClient.rpc(
              "append_settlement",
              settlementArgs(groupId, { fromId: bruno.id, toUserId: alice.id }),
            ),
          ),
        ),
      ).resolves.toBe("not_party");

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_settlement",
              settlementArgs(groupId, { fromKind: "guest", fromId: alice.id, toUserId: bruno.id }),
            ),
          ),
        ),
      ).resolves.toBe("not_party");

      void guestId;
    });

    it("requires both user parties to be accepted members", async () => {
      const { groupId: invitedGroup } = await createGroup(alice, "Com convidada", [dora.id]);

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_settlement",
              settlementArgs(invitedGroup, { fromId: alice.id, toUserId: dora.id }),
            ),
          ),
        ),
      ).resolves.toBe("counterparty_not_member");
    });

    it("refuses settlements from claimed guests", async () => {
      const { groupId, guestId } = await setupSettlementGroup();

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

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_settlement",
              settlementArgs(groupId, { fromKind: "guest", fromId: guestId, toUserId: alice.id }),
            ),
          ),
        ),
      ).resolves.toBe("guest_claimed");
    });

    it("rejects guest ids outside the group and blocked party pairs", async () => {
      const { groupId, guestId } = await setupSettlementGroup();

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_settlement",
              settlementArgs(groupId, { fromKind: "guest", fromId: randomUUID(), toUserId: alice.id }),
            ),
          ),
        ),
      ).resolves.toBe("invalid_argument");

      const blockedGroup = await setupEncryptedGroup(alice, [bruno, carla]);
      await rpcOk(carlaClient, "block_user", { p_user_id: alice.id });

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_settlement",
              settlementArgs(blockedGroup, { fromId: alice.id, toUserId: carla.id }),
            ),
          ),
        ),
      ).resolves.toBe("member_excluded");

      await rpcOk(carlaClient, "unblock_user", { p_user_id: alice.id });

      void guestId;
    });

    it("enforces epoch, generation, schema and size guards", async () => {
      const { groupId } = await setupSettlementGroup();
      const args = () => settlementArgs(groupId, { fromId: bruno.id, toUserId: alice.id });

      await expect(
        expectRpcError(
          Promise.resolve(
            brunoClient.rpc(
              "append_settlement",
              settlementArgs(groupId, { fromId: bruno.id, toUserId: alice.id, epoch: 3 }),
            ),
          ),
        ),
      ).resolves.toBe("stale_epoch");

      await expect(
        expectRpcError(
          Promise.resolve(
            brunoClient.rpc(
              "append_settlement",
              settlementArgs(groupId, { fromId: bruno.id, toUserId: alice.id, generation: 9 }),
            ),
          ),
        ),
      ).resolves.toBe("stale_account_key");

      await expect(
        expectRpcError(
          Promise.resolve(
            brunoClient.rpc(
              "append_settlement",
              settlementArgs(groupId, { fromId: bruno.id, toUserId: alice.id, schemaVersion: 2 }),
            ),
          ),
        ),
      ).resolves.toBe("unsupported_schema");

      await expect(
        expectRpcError(
          Promise.resolve(
            brunoClient.rpc("append_settlement", {
              ...settlementArgs(groupId, { fromId: bruno.id, toUserId: alice.id }),
              p_money_ct: hex(1025),
            }),
          ),
        ),
      ).resolves.toBe("invalid_argument");

      await expect(
        expectRpcError(
          Promise.resolve(
            brunoClient.rpc("append_settlement", {
              ...settlementArgs(groupId, { fromId: bruno.id, toUserId: alice.id }),
              p_signature: hex(63),
            }),
          ),
        ),
      ).resolves.toBe("invalid_argument");

      await expect(
        expectRpcError(
          Promise.resolve(
            brunoClient.rpc(
              "append_settlement",
              settlementArgs(groupId, { fromId: bruno.id, toUserId: bruno.id }),
            ),
          ),
        ),
      ).resolves.toBe("invalid_argument");

      await withPg(async (db) => {
        await db.query("update public.groups set rotation_required_at = now() where id = $1", [groupId]);
      });
      await expect(
        expectRpcError(Promise.resolve(brunoClient.rpc("append_settlement", args()))),
      ).resolves.toBe("epoch_rotation_required");
    });

    it("replays the stored ack for identical operations and refuses changed fields", async () => {
      const { groupId } = await setupSettlementGroup();
      const operationId = randomUUID();
      const settlementId = randomUUID();
      const moneyCt = hex(32);
      const signature = hex(64);

      const first = await rpcOk<SettlementResult>(
        brunoClient,
        "append_settlement",
        settlementArgs(groupId, {
          settlementId,
          operationId,
          fromId: bruno.id,
          toUserId: alice.id,
          moneyCt,
          signature,
        }),
      );
      expect(first.eventId).not.toBeNull();

      const replay = await rpcOk<SettlementResult>(
        brunoClient,
        "append_settlement",
        settlementArgs(groupId, {
          settlementId,
          operationId,
          fromId: bruno.id,
          toUserId: alice.id,
          moneyCt,
          signature,
        }),
      );
      expect(replay.eventId).toBeNull();
      expect(replay.settlementId).toBe(settlementId);

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_settlement",
              settlementArgs(groupId, {
                settlementId,
                operationId,
                fromId: bruno.id,
                toUserId: alice.id,
                moneyCt,
                signature,
              }),
            ),
          ),
        ),
      ).resolves.toBe("invalid_argument");

      await expect(
        expectRpcError(
          Promise.resolve(
            brunoClient.rpc(
              "append_settlement",
              settlementArgs(groupId, {
                settlementId,
                operationId,
                fromId: bruno.id,
                toUserId: carla.id,
                moneyCt,
                signature,
              }),
            ),
          ),
        ),
      ).resolves.toBe("invalid_argument");
    });

    it("refuses replaying an operation whose settlement was voided", async () => {
      const { groupId } = await setupSettlementGroup();
      const operationId = randomUUID();
      const settlementId = randomUUID();
      const moneyCt = hex(32);
      const signature = hex(64);
      const call = () =>
        settlementArgs(groupId, {
          settlementId,
          operationId,
          fromId: bruno.id,
          toUserId: alice.id,
          moneyCt,
          signature,
        });

      await rpcOk<SettlementResult>(brunoClient, "append_settlement", call());
      await rpcOk<VoidResult>(aliceClient, "append_settlement_void", {
        p_settlement_id: settlementId,
        p_author_generation: 1,
        p_signature: hex(64),
      });

      await expect(
        expectRpcError(Promise.resolve(brunoClient.rpc("append_settlement", call()))),
      ).resolves.toBe("settlement_voided");
    });

    it("acks a settlement retry after an epoch rotation", async () => {
      const { groupId } = await setupSettlementGroup();
      const operationId = randomUUID();
      const settlementId = randomUUID();
      const moneyCt = hex(32);
      const signature = hex(64);
      const call = () =>
        settlementArgs(groupId, {
          settlementId,
          operationId,
          fromId: bruno.id,
          toUserId: alice.id,
          moneyCt,
          signature,
        });

      const first = await rpcOk<SettlementResult>(brunoClient, "append_settlement", call());
      expect(first.eventId).not.toBeNull();

      await rpcOk(authenticateAs(alice), "rotate_group_epoch", {
        p_group_id: groupId,
        p_expected_epoch: 1,
        p_wraps: [alice, bruno, carla].map((member) => ({
          epoch: 2,
          recipientId: member.id,
          recipientGeneration: 1,
          sealed: hex(48),
        })),
      });

      const retry = await rpcOk<SettlementResult>(brunoClient, "append_settlement", call());
      expect(retry.eventId).toBeNull();
      expect(retry.settlementId).toBe(settlementId);

      const rows = await withPg(async (db) =>
        (
          await db.query<{ count: string }>(
            "select count(*)::text as count from public.ledger_settlements where operation_id = $1",
            [operationId],
          )
        ).rows,
      );
      expect(rows[0].count).toBe("1");
    });
  });

  describe("append_settlement_void", () => {
    async function recordSettlement(groupId: string): Promise<string> {
      const result = await rpcOk<SettlementResult>(
        brunoClient,
        "append_settlement",
        settlementArgs(groupId, { fromId: bruno.id, toUserId: alice.id }),
      );
      return result.settlementId;
    }

    it("voids by a user party and stores the void fact", async () => {
      const groupId = await setupEncryptedGroup(alice, [bruno]);
      const settlementId = await recordSettlement(groupId);

      const result = await rpcOk<VoidResult>(aliceClient, "append_settlement_void", {
        p_settlement_id: settlementId,
        p_author_generation: 1,
        p_signature: hex(64),
      });
      expect(result.eventId).not.toBeNull();

      const rows = await withPg(async (db) =>
        (
          await db.query<{ void_seq: string; void_author_id: string; event_kind: string | null }>(
            "select s.void_seq::text, s.void_author_id::text, e.kind::text as event_kind " +
              "from public.ledger_settlements s " +
              "left join lateral (select kind from public.group_events where ledger_settlement_id = s.id and kind = 'settlement_voided') e on true " +
              "where s.id = $1",
            [settlementId],
          )
        ).rows,
      );
      expect(rows[0].void_seq).toBe(result.ledgerVersion.toString());
      expect(rows[0].void_author_id).toBe(alice.id);
      expect(rows[0].event_kind).toBe("settlement_voided");
    });

    it("denies non-parties, non-members, double voids and stale generations", async () => {
      const groupId = await setupEncryptedGroup(alice, [bruno, carla]);
      const settlementId = await recordSettlement(groupId);

      await expect(
        expectRpcError(
          Promise.resolve(
            carlaClient.rpc("append_settlement_void", {
              p_settlement_id: settlementId,
              p_author_generation: 1,
              p_signature: hex(64),
            }),
          ),
        ),
      ).resolves.toBe("not_party");

      await expect(
        expectRpcError(
          Promise.resolve(
            carlaClient.rpc("append_settlement_void", {
              p_settlement_id: randomUUID(),
              p_author_generation: 1,
              p_signature: hex(64),
            }),
          ),
        ),
      ).resolves.toBe("settlement_not_found");

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc("append_settlement_void", {
              p_settlement_id: settlementId,
              p_author_generation: 4,
              p_signature: hex(64),
            }),
          ),
        ),
      ).resolves.toBe("stale_account_key");

      await rpcOk<VoidResult>(aliceClient, "append_settlement_void", {
        p_settlement_id: settlementId,
        p_author_generation: 1,
        p_signature: hex(64),
      });

      await expect(
        expectRpcError(
          Promise.resolve(
            brunoClient.rpc("append_settlement_void", {
              p_settlement_id: settlementId,
              p_author_generation: 1,
              p_signature: hex(64),
            }),
          ),
        ),
      ).resolves.toBe("settlement_voided");
    });

    it("keeps refusing voids from members who left", async () => {
      const groupId = await setupEncryptedGroup(alice, [bruno]);
      const settlementId = await recordSettlement(groupId);

      await withPg(async (db) => {
        await db.query("delete from public.group_members where group_id = $1 and user_id = $2", [
          groupId,
          alice.id,
        ]);
      });

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc("append_settlement_void", {
              p_settlement_id: settlementId,
              p_author_generation: 1,
              p_signature: hex(64),
            }),
          ),
        ),
      ).resolves.toBe("not_a_member");
    });

    it("lets the guest's claimer void settlements recorded before the claim", async () => {
      const groupId = await setupEncryptedGroup(alice, [bruno, carla]);
      const guestId = randomUUID();
      await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, {
          participants: sortedIds([alice.id, bruno.id]),
          guestIds: [guestId],
        }),
      );

      const settled = await rpcOk<SettlementResult>(
        aliceClient,
        "append_settlement",
        settlementArgs(groupId, { fromKind: "guest", fromId: guestId, toUserId: alice.id }),
      );
      expect(settled.eventId).not.toBeNull();

      await withPg(async (db) => {
        const seq = await db.query<{ seq: string }>(
          "select public.next_ledger_seq($1::uuid)::text as seq",
          [groupId],
        );
        await db.query(
          "update public.ledger_guests set claimed_by = $1, claimed_at = now(), claimed_seq = $2::bigint where id = $3",
          [carla.id, seq.rows[0].seq, guestId],
        );
      });

      const result = await rpcOk<VoidResult>(carlaClient, "append_settlement_void", {
        p_settlement_id: settled.settlementId,
        p_author_generation: 1,
        p_signature: hex(64),
      });
      expect(result.eventId).not.toBeNull();

      const rows = await withPg(async (db) =>
        (
          await db.query<{ void_author_id: string; event_kind: string | null }>(
            "select s.void_author_id::text, e.kind::text as event_kind " +
              "from public.ledger_settlements s " +
              "left join lateral (select kind from public.group_events where ledger_settlement_id = s.id and kind = 'settlement_voided') e on true " +
              "where s.id = $1",
            [settled.settlementId],
          )
        ).rows,
      );
      expect(rows[0]).toMatchObject({ void_author_id: carla.id, event_kind: "settlement_voided" });
    });

    it("refuses voids while an epoch rotation is required", async () => {
      const groupId = await setupEncryptedGroup(alice, [bruno]);
      const settlementId = await recordSettlement(groupId);

      await withPg(async (db) => {
        await db.query("update public.groups set rotation_required_at = now() where id = $1", [groupId]);
      });

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc("append_settlement_void", {
              p_settlement_id: settlementId,
              p_author_generation: 1,
              p_signature: hex(64),
            }),
          ),
        ),
      ).resolves.toBe("epoch_rotation_required");
    });
  });
});
