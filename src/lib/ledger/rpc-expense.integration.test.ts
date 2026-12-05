import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  createTestUsers,
  createGroupWithMembers,
  createExpense,
  equalSplitPayload,
  getBalances,
  expectRpcError,
  authenticateAs,
  withPg,
  resetRateLimit,
  decodeRpcData,
  type CreateExpenseInput,
  type TestUser,
} from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { assertLedgerInvariantsAfterEach } from "@/test/ledger-invariants";
import { decodeMutationAck, decodeExpensePage } from "@/lib/ledger/decode";
import {
  decodeExpenseDetail,
  fail,
  id,
  isRecord,
} from "@/lib/ledger/decode-expense";
import type { ExpenseDetail, MutationAck } from "@/types/ledger";

assertLedgerInvariantsAfterEach();

type RpcResult = { data: unknown; error: { message: string } | null };

const OCCURRED_ON = "2026-09-01";

let alice: TestUser;
let bruno: TestUser;
let carla: TestUser;
let outsider: TestUser;
let aliceClient: SupabaseClient;
let brunoClient: SupabaseClient;
let carlaClient: SupabaseClient;
let outsiderClient: SupabaseClient;
// Shared fixture for the pure-validation tests: every payload-rule error is
// raised before any row is written, so the group is never mutated by them.
let validationGroupId: string;

async function callRpc(
  client: SupabaseClient,
  fn: string,
  args: Record<string, unknown>,
): Promise<RpcResult> {
  const { data, error } = (await client.rpc(fn, args)) as RpcResult;
  return { data, error };
}

function expenseAck(
  fn: string,
  data: unknown,
): MutationAck & { expenseId: string; versionNo: number } {
  const ack = decodeRpcData(fn, data, decodeMutationAck);
  if (typeof ack.expenseId !== "string" || typeof ack.versionNo !== "number") {
    throw new Error(`${fn} ack is missing expenseId or versionNo`);
  }
  return { ...ack, expenseId: ack.expenseId, versionNo: ack.versionNo };
}

async function createExpenseAck(
  actor: TestUser,
  input: CreateExpenseInput,
): Promise<MutationAck & { expenseId: string; versionNo: number }> {
  return expenseAck("create_expense", await createExpense(actor, input));
}

function guestClaimToken(fn: string, data: unknown): string {
  return decodeRpcData(fn, data, (raw) => {
    if (!isRecord(raw)) return fail<string>(["token"]);
    return id(raw.token, ["token"]);
  });
}

async function getExpense(expenseId: string): Promise<ExpenseDetail> {
  const { data, error } = await callRpc(aliceClient, "get_expense", {
    p_expense_id: expenseId,
  });
  expect(error).toBeNull();
  return decodeRpcData("get_expense", data, decodeExpenseDetail);
}

function createArgs(
  groupId: string,
  totalCents: number,
  payload: unknown,
  overrides: Partial<{
    expenseType: "single_amount" | "itemized";
    feeBps: number;
    fixedFee: number;
    clientId: string;
    receiptAccessKey: string | null;
  }> = {},
): Record<string, unknown> {
  return {
    p_client_id: overrides.clientId ?? crypto.randomUUID(),
    p_group_id: groupId,
    p_occurred_on: OCCURRED_ON,
    p_title: "Despesa teste",
    p_merchant_name: null,
    p_expense_type: overrides.expenseType ?? "single_amount",
    p_total_cents: totalCents,
    p_service_fee_bps: overrides.feeBps ?? 0,
    p_fixed_fee_cents: overrides.fixedFee ?? 0,
    p_payload: payload,
    p_chave_acesso: overrides.receiptAccessKey ?? null,
  };
}

function editArgs(
  expenseId: string,
  expectedVersionNo: number,
  totalCents: number,
  payload: unknown,
): Record<string, unknown> {
  return {
    p_expense_id: expenseId,
    p_expected_version_no: expectedVersionNo,
    p_occurred_on: OCCURRED_ON,
    p_title: "Despesa teste",
    p_merchant_name: null,
    p_expense_type: "single_amount",
    p_total_cents: totalCents,
    p_service_fee_bps: 0,
    p_fixed_fee_cents: 0,
    p_payload: payload,
  };
}

beforeEach(async () => {
  if (alice?.id) {
    await resetRateLimit("group_creates", alice.id);
  }
});

describe.skipIf(!isIntegrationTestReady)("ledger expense RPCs", () => {
  beforeAll(async () => {
    [alice, bruno, carla, outsider] = await createTestUsers(4);
    aliceClient = authenticateAs(alice);
    brunoClient = authenticateAs(bruno);
    carlaClient = authenticateAs(carla);
    outsiderClient = authenticateAs(outsider);
    validationGroupId = await createGroupWithMembers(alice, [bruno, carla]);
  });

  it("create returns the exact mutation ack and equal-split balances around the payer", async () => {
    const groupId = await createGroupWithMembers(alice, [bruno]);
    const ack = await createExpenseAck(alice, {
      groupId,
      totalCents: 3000,
      payload: equalSplitPayload([alice.id, bruno.id], 3000),
    });

    expect(Object.keys(ack).sort()).toEqual([
      "eventId",
      "expenseId",
      "groupId",
      "ledgerVersion",
      "versionNo",
    ]);
    expect(ack.versionNo).toBe(1);
    expect(ack.eventId).not.toBeNull();

    const balances = await getBalances(groupId);
    expect(balances.find((row) => row.participant_id === alice.id)?.net_cents).toBe(1500);
    expect(balances.find((row) => row.participant_id === bruno.id)?.net_cents).toBe(-1500);
    expect(balances.reduce((sum, row) => sum + row.net_cents, 0)).toBe(0);
  });

  it("replaying the same p_client_id returns the same expense without a new version or event", async () => {
    const groupId = await createGroupWithMembers(alice, [bruno]);
    const clientId = crypto.randomUUID();
    const payload = equalSplitPayload([alice.id, bruno.id], 2000);
    const first = await createExpenseAck(alice, {
      groupId,
      totalCents: 2000,
      payload,
      clientId,
    });
    const replay = await createExpenseAck(alice, {
      groupId,
      totalCents: 2000,
      payload,
      clientId,
    });

    expect(replay.expenseId).toBe(first.expenseId);
    expect(replay.eventId).toBeNull();
    expect(replay.versionNo).toBe(1);
    expect(replay.ledgerVersion).toBe(first.ledgerVersion);

    const detail = await getExpense(first.expenseId);
    expect(detail.expense.currentVersionNo).toBe(1);
    expect(detail.versions).toHaveLength(1);
  });
  it("persists a valid receipt key and scopes duplicate detection to the creator", async () => {
    const aliceGroupId = await createGroupWithMembers(alice, [bruno]);
    const receiptKey = "12345678901234567890123456789012345678901234";
    const clientId = crypto.randomUUID();
    const aliceExpense = await createExpenseAck(alice, {
      groupId: aliceGroupId,
      totalCents: 2000,
      payload: equalSplitPayload([alice.id, bruno.id], 2000),
      clientId,
      receiptAccessKey: receiptKey,
    });

    const persisted = await withPg((client) =>
      client.query<{ chave_acesso: string | null }>(
        "select chave_acesso from public.expenses where id = $1",
        [aliceExpense.expenseId],
      ),
    );
    expect(persisted.rows[0]?.chave_acesso).toBe(receiptKey);
    const malformedReplay = await callRpc(
      aliceClient,
      "create_expense",
      createArgs(aliceGroupId, 2000, equalSplitPayload([alice.id, bruno.id], 2000), {
        clientId,
        receiptAccessKey: "123",
      }),
    );
    expect(malformedReplay.error).toBeNull();
    expect(expenseAck("create_expense", malformedReplay.data).expenseId).toBe(
      aliceExpense.expenseId,
    );

    const secondAliceGroupId = await createGroupWithMembers(alice, [bruno]);
    expect(
      await expectRpcError(
        callRpc(
          aliceClient,
          "create_expense",
          createArgs(secondAliceGroupId, 2000, equalSplitPayload([alice.id, bruno.id], 2000), {
            receiptAccessKey: receiptKey,
          }),
        ),
      ),
    ).toBe("duplicate_receipt");

    const brunoGroupId = await createGroupWithMembers(bruno, [carla]);
    const brunoExpense = await createExpense(bruno, {
      groupId: brunoGroupId,
      totalCents: 2000,
      payload: equalSplitPayload([bruno.id, carla.id], 2000),
      receiptAccessKey: receiptKey,
    });
    expect(brunoExpense.expenseId).not.toBe(aliceExpense.expenseId);
  });
  it("serializes the same receipt key across groups for one creator", async () => {
    const [groupA, groupB] = await Promise.all([
      createGroupWithMembers(alice, [bruno]),
      createGroupWithMembers(alice, [bruno]),
    ]);
    const receiptKey = "11223344556677889900112233445566778899001122";
    const payload = equalSplitPayload([alice.id, bruno.id], 2000);
    const clientIdA = crypto.randomUUID();
    const clientIdB = crypto.randomUUID();
    const results = await Promise.all([
      callRpc(
        aliceClient,
        "create_expense",
        createArgs(groupA, 2000, payload, { clientId: clientIdA, receiptAccessKey: receiptKey }),
      ),
      callRpc(
        aliceClient,
        "create_expense",
        createArgs(groupB, 2000, payload, { clientId: clientIdB, receiptAccessKey: receiptKey }),
      ),
    ]);

    const successful = results.filter((result) => result.error === null);
    const rejected = results.filter((result) => result.error !== null);
    expect(successful).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.error?.message).toBe("duplicate_receipt");

    const activeRows = await withPg((client) =>
      client.query<{ count: number }>(
        "select count(*)::int as count from public.expenses " +
          "where creator_id = $1 and chave_acesso = $2 and status = 'active'",
        [alice.id, receiptKey],
      ),
    );
    expect(activeRows.rows[0]?.count).toBe(1);

    const winningResult = expenseAck("create_expense", successful[0]?.data);
    const winningClientId = winningResult.groupId === groupA ? clientIdA : clientIdB;
    const replay = await callRpc(
      aliceClient,
      "create_expense",
      createArgs(winningResult.groupId, 2000, payload, {
        clientId: winningClientId,
        receiptAccessKey: receiptKey,
      }),
    );
    expect(replay.error).toBeNull();
    expect(expenseAck("create_expense", replay.data).expenseId).toBe(
      winningResult.expenseId,
    );
  });

  it("rejects malformed receipt keys and preserves member authorization before key validation", async () => {
    const groupId = await createGroupWithMembers(alice, [bruno]);
    const payload = equalSplitPayload([alice.id, bruno.id], 2000);

    expect(
      await expectRpcError(
        callRpc(aliceClient, "create_expense", createArgs(groupId, 2000, payload, {
          receiptAccessKey: "123",
        })),
      ),
    ).toBe("invalid_argument");

    expect(
      await expectRpcError(
        callRpc(
          outsiderClient,
          "create_expense",
          createArgs(groupId, 2000, payload, {
            receiptAccessKey: "not-a-receipt-key",
          }),
        ),
      ),
    ).toBe("not_a_member");
  });

  it("allows an active key after deletion and rejects restoring the older duplicate", async () => {
    const groupId = await createGroupWithMembers(alice, [bruno]);
    const receiptKey = "98765432109876543210987654321098765432109876";
    const payload = equalSplitPayload([alice.id, bruno.id], 2000);
    const first = await createExpenseAck(alice, {
      groupId,
      totalCents: 2000,
      payload,
      receiptAccessKey: receiptKey,
    });

    expect(
      (await callRpc(aliceClient, "delete_expense", { p_expense_id: first.expenseId })).error,
    ).toBeNull();

    const second = await createExpenseAck(alice, {
      groupId,
      totalCents: 2000,
      payload,
      receiptAccessKey: receiptKey,
    });
    expect(second.expenseId).not.toBe(first.expenseId);

    expect(
      await expectRpcError(
        callRpc(aliceClient, "restore_expense", { p_expense_id: first.expenseId }),
      ),
    ).toBe("duplicate_receipt");

    expect(
      (await callRpc(aliceClient, "delete_expense", { p_expense_id: second.expenseId })).error,
    ).toBeNull();
    expect(
      (await callRpc(aliceClient, "restore_expense", { p_expense_id: first.expenseId })).error,
    ).toBeNull();
  });

  it("replaying a deleted p_client_id raises expense_deleted while an active one stays idempotent", async () => {
    const groupId = await createGroupWithMembers(alice, [bruno]);
    const clientId = crypto.randomUUID();
    const payload = equalSplitPayload([alice.id, bruno.id], 2000);
    const first = await createExpenseAck(alice, {
      groupId,
      totalCents: 2000,
      payload,
      clientId,
    });
    const replay = await createExpenseAck(alice, {
      groupId,
      totalCents: 2000,
      payload,
      clientId,
    });
    expect(replay.expenseId).toBe(first.expenseId);
    expect(replay.eventId).toBeNull();

    const { error: deleteError } = await callRpc(aliceClient, "delete_expense", {
      p_expense_id: first.expenseId,
    });
    expect(deleteError).toBeNull();

    expect(
      await expectRpcError(
        callRpc(aliceClient, "create_expense", createArgs(groupId, 2000, payload, { clientId })),
      ),
    ).toBe("expense_deleted");

    const afterReplay = await getExpense(first.expenseId);
    expect(afterReplay.expense.status).toBe("deleted");
    expect(afterReplay.versions).toHaveLength(1);
  });

  it("create rejects a payload whose participants exclude the creator", async () => {
    const payload = {
      items: [],
      participants: [
        { kind: "user", userId: bruno.id },
        { kind: "user", userId: carla.id },
      ],
      shares: [1000, 1000],
      payers: [{ participantIndex: 0, amountCents: 2000 }],
      itemAssignments: null,
    };
    expect(
      await expectRpcError(
        callRpc(aliceClient, "create_expense", createArgs(validationGroupId, 2000, payload)),
      ),
    ).toBe("creator_not_participant");
  });

  it("edit total recomputes balances and records [old, new] in changeSummary.totalCents", async () => {
    const groupId = await createGroupWithMembers(alice, [bruno]);
    const created = await createExpense(alice, {
      groupId,
      totalCents: 2000,
      payload: equalSplitPayload([alice.id, bruno.id], 2000),
    });

    const { error } = await callRpc(
      aliceClient,
      "edit_expense",
      editArgs(created.expenseId, 1, 5000, equalSplitPayload([alice.id, bruno.id], 5000)),
    );
    expect(error).toBeNull();

    const balances = await getBalances(groupId);
    expect(balances.find((row) => row.participant_id === alice.id)?.net_cents).toBe(2500);
    expect(balances.find((row) => row.participant_id === bruno.id)?.net_cents).toBe(-2500);

    const detail = await getExpense(created.expenseId);
    expect(detail.current.changeSummary?.totalCents).toEqual([2000, 5000]);
    expect(detail.versions).toHaveLength(2);
    expect(detail.versions[0]?.versionNo).toBe(2);
  });

  it("edit swapping only the payer reports payersChanged without a total change", async () => {
    const groupId = await createGroupWithMembers(alice, [bruno]);
    const created = await createExpense(alice, {
      groupId,
      totalCents: 2000,
      payload: equalSplitPayload([alice.id, bruno.id], 2000, 0),
    });

    const { error } = await callRpc(
      aliceClient,
      "edit_expense",
      editArgs(created.expenseId, 1, 2000, equalSplitPayload([alice.id, bruno.id], 2000, 1)),
    );
    expect(error).toBeNull();

    const balances = await getBalances(groupId);
    expect(balances.find((row) => row.participant_id === alice.id)?.net_cents).toBe(-1000);
    expect(balances.find((row) => row.participant_id === bruno.id)?.net_cents).toBe(1000);

    const detail = await getExpense(created.expenseId);
    expect(detail.current.changeSummary?.payersChanged).toBe(true);
    expect(detail.current.changeSummary?.totalCents).toBeNull();
  });

  it("edit adding a participant reports them in participantsAdded and balances", async () => {
    const groupId = await createGroupWithMembers(alice, [bruno, carla]);
    const created = await createExpense(alice, {
      groupId,
      totalCents: 2000,
      payload: equalSplitPayload([alice.id, bruno.id], 2000),
    });

    const { error } = await callRpc(
      aliceClient,
      "edit_expense",
      editArgs(
        created.expenseId,
        1,
        2000,
        equalSplitPayload([alice.id, bruno.id, carla.id], 2000),
      ),
    );
    expect(error).toBeNull();

    const detail = await getExpense(created.expenseId);
    expect(detail.current.changeSummary?.participantsAdded).toEqual([carla.id]);

    const balances = await getBalances(groupId);
    expect(balances.find((row) => row.participant_id === carla.id)?.net_cents).toBe(-666);
  });

  it("edit removing a participant reports participantsRemoved and drops their balance", async () => {
    const groupId = await createGroupWithMembers(alice, [bruno, carla]);
    const created = await createExpense(alice, {
      groupId,
      totalCents: 3000,
      payload: equalSplitPayload([alice.id, bruno.id, carla.id], 3000),
    });

    const { error } = await callRpc(
      aliceClient,
      "edit_expense",
      editArgs(created.expenseId, 1, 3000, equalSplitPayload([alice.id, bruno.id], 3000)),
    );
    expect(error).toBeNull();

    const detail = await getExpense(created.expenseId);
    expect(detail.current.changeSummary?.participantsRemoved).toEqual([carla.id]);

    const balances = await getBalances(groupId);
    expect(balances.find((row) => row.participant_id === carla.id)).toBeUndefined();
    expect(balances.find((row) => row.participant_id === alice.id)?.net_cents).toBe(1500);
    expect(balances.find((row) => row.participant_id === bruno.id)?.net_cents).toBe(-1500);
  });

  it("edit ONLY the date preserves version 1 old date and records new date on version 2", async () => {
    const groupId = await createGroupWithMembers(alice, [bruno]);
    const oldDate = "2026-08-01";
    const newDate = "2026-08-15";
    const payload = equalSplitPayload([alice.id, bruno.id], 2000);

    const created = await createExpense(alice, {
      groupId,
      totalCents: 2000,
      occurredOn: oldDate,
      payload,
    });

    const { error } = await callRpc(aliceClient, "edit_expense", {
      p_expense_id: created.expenseId,
      p_expected_version_no: 1,
      p_occurred_on: newDate,
      p_title: "Despesa teste",
      p_merchant_name: null,
      p_expense_type: "single_amount",
      p_total_cents: 2000,
      p_service_fee_bps: 0,
      p_fixed_fee_cents: 0,
      p_payload: payload,
    });
    expect(error).toBeNull();

    // Verify through get_expense history and current version
    const detail = await getExpense(created.expenseId);
    expect(detail.expense.occurredOn).toBe(newDate);
    expect(detail.current.versionNo).toBe(2);
    expect(detail.current.occurredOn).toBe(newDate);
    expect(detail.versions).toHaveLength(2);

    const v2 = detail.versions.find((v) => v.versionNo === 2);
    const v1 = detail.versions.find((v) => v.versionNo === 1);
    expect(v2?.occurredOn).toBe(newDate);
    expect(v1?.occurredOn).toBe(oldDate);

    // Verify through get_group_expenses summary header joining current
    const { data: pageData, error: pageErr } = await callRpc(aliceClient, "get_group_expenses", {
      p_group_id: groupId,
      p_limit: 10,
    });
    expect(pageErr).toBeNull();
    const page = decodeRpcData("get_group_expenses", pageData, decodeExpensePage);
    const summary = page.expenses.find((e) => e.id === created.expenseId);
    expect(summary?.versionNo).toBe(2);
    expect(summary?.occurredOn).toBe(newDate);
  });

  it("deferred foreign keys: create, edit version bump, and claim tuple deletion maintain consistency", async () => {
    const groupId = await createGroupWithMembers(alice, [bruno]);
    const guestName = "Convidado FK Test";
    const payloadWithGuest = {
      items: [],
      participants: [
        { kind: "user", userId: alice.id },
        { kind: "guest", displayName: guestName },
      ],
      shares: [1000, 1000],
      payers: [{ participantIndex: 0, amountCents: 2000 }],
      itemAssignments: null,
    };

    // 1. Create flow works with deferred FK (expenses row inserted before expense_versions in same tx)
    const created = await createExpense(alice, {
      groupId,
      totalCents: 2000,
      occurredOn: "2026-08-01",
      payload: payloadWithGuest,
    });
    expect(created.expenseId).toBeDefined();

    // Find the guest id
    const detailBefore = await getExpense(created.expenseId);
    const guestPart = detailBefore.participants.find((p) => p.kind === "guest");
    expect(guestPart?.guest?.id).toBeDefined();
    const guestId = guestPart!.guest!.id;

    // Issue claim token and claim the guest
    const { data: tokenData } = await callRpc(
      aliceClient,
      "create_guest_claim_token",
      { p_guest_id: guestId },
    );
    const token = guestClaimToken("create_guest_claim_token", tokenData);

    const { error: claimErr } = await callRpc(brunoClient, "claim_guest", {
      p_token: token,
    });
    expect(claimErr).toBeNull();

    // 2. Editing bumps versions without violation
    const { error: editErr } = await callRpc(aliceClient, "edit_expense", {
      p_expense_id: created.expenseId,
      p_expected_version_no: 1,
      p_occurred_on: "2026-08-02",
      p_title: "Despesa FK v2",
      p_merchant_name: null,
      p_expense_type: "single_amount",
      p_total_cents: 3000,
      p_service_fee_bps: 0,
      p_fixed_fee_cents: 0,
      p_payload: equalSplitPayload([alice.id, bruno.id], 3000),
    });
    expect(editErr).toBeNull();

    const detailAfter = await getExpense(created.expenseId);
    expect(detailAfter.expense.currentVersionNo).toBe(2);

    // 3. Deleting a version-cited claim tuple is consistent
    await withPg(async (pg) => {
      const res = await pg.query("DELETE FROM public.guests WHERE id = $1", [guestId]);
      expect(res.rowCount).toBe(1);
    });
  });

  it("edit rejects a stale p_expected_version_no", async () => {
    const groupId = await createGroupWithMembers(alice, [bruno]);
    const created = await createExpense(alice, {
      groupId,
      totalCents: 2000,
      payload: equalSplitPayload([alice.id, bruno.id], 2000),
    });
    expect(
      await expectRpcError(
        callRpc(
          aliceClient,
          "edit_expense",
          editArgs(created.expenseId, 9, 2000, equalSplitPayload([alice.id, bruno.id], 2000)),
        ),
      ),
    ).toBe("stale_version");
  });

  it("editing a deleted expense fails with expense_deleted", async () => {
    const groupId = await createGroupWithMembers(alice, [bruno]);
    const created = await createExpense(alice, {
      groupId,
      totalCents: 2000,
      payload: equalSplitPayload([alice.id, bruno.id], 2000),
    });
    const { error: deleteError } = await callRpc(aliceClient, "delete_expense", {
      p_expense_id: created.expenseId,
    });
    expect(deleteError).toBeNull();

    expect(
      await expectRpcError(
        callRpc(
          aliceClient,
          "edit_expense",
          editArgs(created.expenseId, 1, 3000, equalSplitPayload([alice.id, bruno.id], 3000)),
        ),
      ),
    ).toBe("expense_deleted");
  });

  it("delete empties balances and marks the expense deleted by the actor; restore reverses both", async () => {
    const groupId = await createGroupWithMembers(alice, [bruno]);
    const created = await createExpense(alice, {
      groupId,
      totalCents: 2000,
      payload: equalSplitPayload([alice.id, bruno.id], 2000),
    });
    const balancesBefore = await getBalances(groupId);
    expect(balancesBefore).not.toHaveLength(0);

    const { error: deleteError } = await callRpc(aliceClient, "delete_expense", {
      p_expense_id: created.expenseId,
    });
    expect(deleteError).toBeNull();

    expect(await getBalances(groupId)).toHaveLength(0);
    const deleted = await getExpense(created.expenseId);
    expect(deleted.expense.status).toBe("deleted");
    expect(deleted.expense.deletedBy).toBe(alice.id);
    expect(deleted.expense.deletedAt).not.toBeNull();
    expect(deleted.participants).toEqual([
      expect.objectContaining({
        user: expect.objectContaining({ id: alice.id }),
        shareCents: 1000,
        paidCents: 2000,
      }),
      expect.objectContaining({
        user: expect.objectContaining({ id: bruno.id }),
        shareCents: 1000,
        paidCents: 0,
      }),
    ]);

    const { error: restoreError } = await callRpc(aliceClient, "restore_expense", {
      p_expense_id: created.expenseId,
    });
    expect(restoreError).toBeNull();

    expect(await getBalances(groupId)).toEqual(balancesBefore);
    const restored = await getExpense(created.expenseId);
    expect(restored.expense.status).toBe("active");
    expect(restored.expense.deletedBy).toBeNull();
    expect(restored.expense.deletedAt).toBeNull();
  });

  it("a second delete and a second restore fail idempotently with exactly one event each", async () => {
    const groupId = await createGroupWithMembers(alice, [bruno]);
    const created = await createExpense(alice, {
      groupId,
      totalCents: 2000,
      payload: equalSplitPayload([alice.id, bruno.id], 2000),
    });

    const { error: deleteError } = await callRpc(aliceClient, "delete_expense", {
      p_expense_id: created.expenseId,
    });
    expect(deleteError).toBeNull();
    expect(
      await expectRpcError(
        callRpc(aliceClient, "delete_expense", { p_expense_id: created.expenseId }),
      ),
    ).toBe("expense_deleted");

    const { error: restoreError } = await callRpc(aliceClient, "restore_expense", {
      p_expense_id: created.expenseId,
    });
    expect(restoreError).toBeNull();
    expect(
      await expectRpcError(
        callRpc(aliceClient, "restore_expense", { p_expense_id: created.expenseId }),
      ),
    ).toBe("expense_not_deleted");

    const { rows } = await withPg((client) =>
      client.query<{ kind: string; count: number }>(
        "select kind, count(*)::int as count from public.group_events " +
          "where group_id = $1 and expense_id = $2 " +
          "and kind in ('expense_deleted','expense_restored') group by kind",
        [groupId, created.expenseId],
      ),
    );
    expect(rows.sort((x, y) => x.kind.localeCompare(y.kind))).toEqual([
      { kind: "expense_deleted", count: 1 },
      { kind: "expense_restored", count: 1 },
    ]);
  });

  it("a non-member cannot create, edit, delete or read a group expense", async () => {
    const groupId = await createGroupWithMembers(alice, [bruno]);
    const created = await createExpense(alice, {
      groupId,
      totalCents: 2000,
      payload: equalSplitPayload([alice.id, bruno.id], 2000),
    });
    const payload = equalSplitPayload([alice.id, bruno.id], 2000);

    expect(
      await expectRpcError(
        callRpc(outsiderClient, "create_expense", createArgs(groupId, 2000, payload)),
      ),
    ).toBe("not_a_member");
    expect(
      await expectRpcError(
        callRpc(outsiderClient, "edit_expense", editArgs(created.expenseId, 1, 2000, payload)),
      ),
    ).toBe("not_a_member");
    expect(
      await expectRpcError(
        callRpc(outsiderClient, "delete_expense", { p_expense_id: created.expenseId }),
      ),
    ).toBe("not_a_member");
    expect(
      await expectRpcError(
        callRpc(outsiderClient, "get_expense", { p_expense_id: created.expenseId }),
      ),
    ).toBe("not_a_member");
  });

  it("a member who is neither author nor participant is refused with not_expense_party on edit, delete and restore", async () => {
    const groupId = await createGroupWithMembers(alice, [bruno, carla]);
    const created = await createExpense(alice, {
      groupId,
      totalCents: 2000,
      payload: equalSplitPayload([alice.id, bruno.id], 2000),
    });
    const payload = equalSplitPayload([alice.id, bruno.id], 2000);

    expect(
      await expectRpcError(
        callRpc(carlaClient, "edit_expense", editArgs(created.expenseId, 1, 2000, payload)),
      ),
    ).toBe("not_expense_party");
    expect(
      await expectRpcError(
        callRpc(carlaClient, "delete_expense", { p_expense_id: created.expenseId }),
      ),
    ).toBe("not_expense_party");

    const untouched = await getExpense(created.expenseId);
    expect(untouched.expense.status).toBe("active");
    expect(untouched.expense.currentVersionNo).toBe(1);
    expect(untouched.versions).toHaveLength(1);

    const { error: deleteError } = await callRpc(aliceClient, "delete_expense", {
      p_expense_id: created.expenseId,
    });
    expect(deleteError).toBeNull();

    expect(
      await expectRpcError(
        callRpc(carlaClient, "restore_expense", { p_expense_id: created.expenseId }),
      ),
    ).toBe("not_expense_party");

    const { error: restoreError } = await callRpc(aliceClient, "restore_expense", {
      p_expense_id: created.expenseId,
    });
    expect(restoreError).toBeNull();
    expect((await getExpense(created.expenseId)).expense.status).toBe("active");
  });

  it("a historical participant who is not the creator may restore a deleted expense; an unrelated member may not", async () => {
    const groupId = await createGroupWithMembers(alice, [bruno, carla]);
    const created = await createExpense(alice, {
      groupId,
      totalCents: 2000,
      payload: equalSplitPayload([alice.id, bruno.id], 2000),
    });

    const { error: brunoEdit } = await callRpc(
      brunoClient,
      "edit_expense",
      editArgs(created.expenseId, 1, 3000, equalSplitPayload([alice.id, bruno.id], 3000)),
    );
    expect(brunoEdit).toBeNull();

    const { error: brunoDelete } = await callRpc(brunoClient, "delete_expense", {
      p_expense_id: created.expenseId,
    });
    expect(brunoDelete).toBeNull();

    const { error: brunoRestore } = await callRpc(brunoClient, "restore_expense", {
      p_expense_id: created.expenseId,
    });
    expect(brunoRestore).toBeNull();

    const restored = await getExpense(created.expenseId);
    expect(restored.expense.status).toBe("active");
    expect(restored.expense.currentVersionNo).toBe(2);
    expect(restored.versions).toHaveLength(2);
    const balances = await getBalances(groupId);
    expect(balances.find((row) => row.participant_id === alice.id)?.net_cents).toBe(1500);
    expect(balances.find((row) => row.participant_id === bruno.id)?.net_cents).toBe(-1500);

    const { error: secondDelete } = await callRpc(brunoClient, "delete_expense", {
      p_expense_id: created.expenseId,
    });
    expect(secondDelete).toBeNull();

    expect(
      await expectRpcError(
        callRpc(carlaClient, "restore_expense", { p_expense_id: created.expenseId }),
      ),
    ).toBe("not_expense_party");

    const { error: creatorRestore } = await callRpc(aliceClient, "restore_expense", {
      p_expense_id: created.expenseId,
    });
    expect(creatorRestore).toBeNull();
    expect((await getExpense(created.expenseId)).expense.status).toBe("active");
  });
});
