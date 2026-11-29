import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { forceLockContentionRace } from "@/test/db-race-barrier";
import type { E2eeActor } from "@/test/e2ee-actor";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { createKeyedGroup, lunchExpense } from "@/test/e2ee-actor-fixtures";
import { decodeExpenseAppendAck } from "@/lib/sync/ledger-append-args";
import type { AppendExpenseDeletionInput, AppendNewExpenseInput } from "@/lib/sync/ledger-write";
import {
  createTestUsers,
  createGroup,
  createE2eeActor,
  acceptInvitation,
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
let aliceActor: E2eeActor;
let brunoActor: E2eeActor;
let carlaActor: E2eeActor;
let outsiderActor: E2eeActor;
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

function newExpense(
  groupId: string,
  userIds: string[],
  totalCents: number,
  receiptAccessKey: string | null = null,
): AppendNewExpenseInput {
  const input = lunchExpense(groupId, userIds);
  return {
    ...input, receiptAccessKey,
    header: { ...input.header, title: "Despesa teste", occurredOn: OCCURRED_ON, totalCents },
    payload: equalSplitPayload(userIds, totalCents),
  };
}

async function expenseEvents({ groupId, expenseId }: AppendExpenseDeletionInput) {
  const { rows } = await withPg((client) =>
    client.query<{ kind: string }>(
      "select kind from public.group_events where group_id = $1 and ledger_expense_id = $2 order by id",
      [groupId, expenseId],
    ),
  );
  return rows.map(({ kind }) => kind);
}

async function expectNets(actors: readonly E2eeActor[], groupId: string, nets: readonly (readonly [string, number])[]) {
  const { balances } = await expectActorsAgree(actors, groupId);
  expect(balances).toHaveLength(nets.length);
  expect(balances).toEqual(expect.arrayContaining(nets.map(([participantId, netCents]) =>
    expect.objectContaining({ participantId, netCents }),
  )));
  expect(balances.reduce((sum, { netCents }) => sum + netCents, 0)).toBe(0);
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
    [aliceActor, brunoActor, carlaActor, outsiderActor] = await Promise.all(
      [alice, bruno, carla, outsider].map(createE2eeActor),
    );
    validationGroupId = await createGroupWithMembers(alice, [bruno, carla]);
  });

  beforeEach(async () => {
    await Promise.all([alice, bruno, carla, outsider].map(({ id }) => resetRateLimit("account_keys.read", id)));
  });

  it("create returns the exact mutation ack and equal-split balances around the payer", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    const input = newExpense(groupId, [alice.id, bruno.id], 3000);
    const ack = await aliceActor.createExpense(input);

    expect(ack).toEqual({
      expenseId: input.expenseId, eventId: expect.any(Number), ledgerVersion: expect.any(Number), versionNo: 1,
    });
    await expectNets([aliceActor, brunoActor], groupId, [[alice.id, 1500], [bruno.id, -1500]]);
  });

  it("replaying the same p_client_id returns the same expense without a new version or event", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    const input = newExpense(groupId, [alice.id, bruno.id], 2000);
    const firstWrite = await aliceActor.prepareExpense(input);
    const first = await firstWrite.send();
    const replay = await aliceActor.prepareExpense(input);

    expect(replay.args.p_money_ct).not.toBe(firstWrite.args.p_money_ct);
    expect(await replay.send()).toEqual({ ...first, eventId: null });
    const rival = { ...input, payload: equalSplitPayload([bruno.id, alice.id], 2000) };
    await expect(brunoActor.createExpense(rival)).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(aliceActor.createExpense({ ...input, expenseId: crypto.randomUUID() }))
      .rejects.toMatchObject({ code: "invalid_argument" });
    expect((await brunoActor.history(input.expenseId)).versions.map(({ versionNo }) => versionNo)).toEqual([1]);
    expect(await expenseEvents(input)).toEqual(["expense_created"]);
    await expectNets([aliceActor, brunoActor], groupId, [[alice.id, 1000], [bruno.id, -1000]]);
  });

  it("persists a receipt digest and scopes duplicate detection to the creator", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    const receiptKey = "12345678901234567890123456789012345678901234";
    const input = newExpense(groupId, [alice.id, bruno.id], 2000, receiptKey);
    const write = await aliceActor.prepareExpense(input);
    const first = await write.send();
    const { rows } = await withPg((client) => client.query<{ digest: string }>(
      "select '\\x' || encode(receipt_digest, 'hex') as digest from public.ledger_expenses where id = $1",
      [input.expenseId],
    ));
    expect(rows[0]?.digest).toBe(write.args.p_receipt_digest);
    expect(rows[0]?.digest).toMatch(/^\\x[0-9a-f]{64}$/);
    const malformedReplay = await aliceActor.client.rpc("append_expense_version", {
      ...write.args, p_receipt_digest: "\\x00",
    });
    expect(malformedReplay.error).toBeNull();
    expect(decodeRpcData("append_expense_version", malformedReplay.data, decodeExpenseAppendAck))
      .toEqual({ ...first, eventId: null });

    const otherGroup = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    await expect(aliceActor.createExpense(newExpense(otherGroup, [alice.id, bruno.id], 2000, receiptKey)))
      .rejects.toMatchObject({ code: "duplicate_receipt" });
    await expectNets([aliceActor, brunoActor], otherGroup, []);

    const brunoGroup = await createKeyedGroup({ owner: bruno, accepted: [carla] });
    const brunoInput = newExpense(brunoGroup, [bruno.id, carla.id], 2000, receiptKey);
    const brunoWrite = await brunoActor.prepareExpense(brunoInput);
    expect(brunoWrite.args.p_receipt_digest).not.toBe(write.args.p_receipt_digest);
    expect((await brunoWrite.send()).expenseId).not.toBe(first.expenseId);
    await expectNets([brunoActor, carlaActor], brunoGroup, [[bruno.id, 1000], [carla.id, -1000]]);
    await expectNets([aliceActor, brunoActor], groupId, [[alice.id, 1000], [bruno.id, -1000]]);
  });

  it("serializes the same receipt key across groups for one creator", async () => {
    const groups = await Promise.all([0, 1].map(() => createKeyedGroup({ owner: alice, accepted: [bruno] })));
    const inputs = groups.map((groupId) =>
      newExpense(groupId, [alice.id, bruno.id], 2000, "11223344556677889900112233445566778899001122"));
    const writes = await Promise.all(inputs.map((input) => aliceActor.prepareExpense(input)));
    const digest = writes[0]?.args.p_receipt_digest;
    const databaseUrl = process.env.SUPABASE_DB_URL;
    if (digest === undefined || !databaseUrl) throw new Error("Receipt lock fixture missing");
    expect(writes[1]?.args.p_receipt_digest).toBe(digest);
    const { result, contention } = await forceLockContentionRace(databaseUrl, {
      lockSql: "select pg_advisory_xact_lock(hashtextextended($1::text || ':' || encode($2::bytea, 'hex'), 0))",
      lockParams: [alice.id, digest],
      queryContains: ["append_expense_version"],
      expectedRacers: 2,
    }, () => Promise.allSettled(writes.map((write) => write.send())));
    expect(contention.observed).toBe(true);
    const winners = result.filter((outcome) => outcome.status === "fulfilled");
    const losers = result.filter((outcome) => outcome.status === "rejected");
    expect(winners).toHaveLength(1);
    expect(losers.map(({ reason }) => reason)).toEqual([expect.objectContaining({ code: "duplicate_receipt" })]);
    const winner = winners[0]?.value;
    const winningInput = inputs.find(({ expenseId }) => expenseId === winner?.expenseId);
    if (!winner || !winningInput) throw new Error("No winning receipt append");

    const { rows } = await withPg((client) => client.query<{ id: string }>(
      "select id from public.ledger_expenses where creator_id = $1 and receipt_digest = $2 and status = 'active'",
      [alice.id, digest],
    ));
    expect(rows).toEqual([{ id: winner.expenseId }]);
    expect(await aliceActor.createExpense(winningInput)).toEqual({ ...winner, eventId: null });
    for (const input of inputs) {
      const won = input.expenseId === winner.expenseId;
      await expectNets([aliceActor, brunoActor], input.groupId, won ? [[alice.id, 1000], [bruno.id, -1000]] : []);
      expect(await expenseEvents(input)).toEqual(won ? ["expense_created"] : []);
    }
  });

  it("rejects malformed receipt keys and preserves member authorization before digest validation", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    const input = newExpense(groupId, [alice.id, bruno.id], 2000);
    const { lastSeq } = await aliceActor.sync(groupId);
    await expect(aliceActor.createExpense({ ...input, receiptAccessKey: "123" }))
      .rejects.toMatchObject({ code: "invalid_argument" });
    const { args } = await aliceActor.prepareExpense(input);
    const malformed = { ...args, p_receipt_digest: "\\x00" };
    expect(await expectRpcError(aliceActor.client.rpc("append_expense_version", malformed))).toBe("invalid_argument");
    expect(await expectRpcError(outsiderActor.client.rpc("append_expense_version", malformed))).toBe("not_a_member");
    expect((await aliceActor.sync(groupId)).lastSeq).toBe(lastSeq);
    await expectNets([aliceActor, brunoActor], groupId, []);
  });

  it("allows an active key after deletion and rejects restoring the older duplicate", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    const key = "98765432109876543210987654321098765432109876";
    const first = newExpense(groupId, [alice.id, bruno.id], 2000, key);
    await aliceActor.createExpense(first);
    await aliceActor.deleteExpense(first);
    await expectNets([aliceActor, brunoActor], groupId, []);
    const second = newExpense(groupId, [alice.id, bruno.id], 2000, key);
    expect((await aliceActor.createExpense(second)).expenseId).not.toBe(first.expenseId);

    await expect(aliceActor.restoreExpense(first)).rejects.toMatchObject({ code: "duplicate_receipt" });
    expect((await brunoActor.history(first.expenseId)).versions.map(({ lifecycle }) => lifecycle)).toEqual(["active", "deleted"]);
    await aliceActor.deleteExpense(second);
    await aliceActor.restoreExpense(first);
    await expectNets([aliceActor, brunoActor], groupId, [[alice.id, 1000], [bruno.id, -1000]]);
    expect(await expenseEvents(first)).toEqual(["expense_created", "expense_deleted", "expense_restored"]);
  });

  it("replaying a deleted p_client_id raises expense_deleted while an active one stays idempotent", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    const input = newExpense(groupId, [alice.id, bruno.id], 2000);
    const first = await aliceActor.createExpense(input);
    expect(await aliceActor.createExpense(input)).toEqual({ ...first, eventId: null });
    await aliceActor.deleteExpense(input);
    await expect(aliceActor.createExpense(input)).rejects.toMatchObject({ code: "expense_deleted" });

    const history = await brunoActor.history(input.expenseId);
    expect(history.versions.map(({ versionNo, lifecycle }) => [versionNo, lifecycle]))
      .toEqual([[1, "active"], [2, "deleted"]]);
    expect(history.chainValid).toBe(true);
    expect(await expenseEvents(input)).toEqual(["expense_created", "expense_deleted"]);
    await expectNets([aliceActor, brunoActor], groupId, []);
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

  it("shares that do not sum to the total fail with share_total_mismatch", async () => {
    const payload = {
      items: [],
      participants: [
        { kind: "user", userId: alice.id },
        { kind: "user", userId: bruno.id },
      ],
      shares: [1000, 1001],
      payers: [{ participantIndex: 0, amountCents: 2000 }],
      itemAssignments: null,
    };
    expect(
      await expectRpcError(
        callRpc(aliceClient, "create_expense", createArgs(validationGroupId, 2000, payload)),
      ),
    ).toBe("share_total_mismatch");
  });

  it("payers that do not sum to the total fail with payer_total_mismatch", async () => {
    const payload = {
      items: [],
      participants: [
        { kind: "user", userId: alice.id },
        { kind: "user", userId: bruno.id },
      ],
      shares: [1000, 1000],
      payers: [{ participantIndex: 0, amountCents: 1999 }],
      itemAssignments: null,
    };
    expect(
      await expectRpcError(
        callRpc(aliceClient, "create_expense", createArgs(validationGroupId, 2000, payload)),
      ),
    ).toBe("payer_total_mismatch");
  });

  it("an itemized expense whose items + fee + fixed fee miss the total fails with itemized_total_mismatch", async () => {
    const subtotal = 10000;
    const feeBps = 1000;
    // Contract: fee = floor((subtotal * bps + 5000) / 10000).
    const fee = Math.floor((subtotal * feeBps + 5000) / 10000);
    const consistentTotal = subtotal + fee;
    const payload = {
      items: [
        {
          description: "Pão de queijo",
          quantityMilliunits: 1000,
          unitPriceCents: subtotal,
          totalPriceCents: subtotal,
        },
      ],
      participants: [
        { kind: "user", userId: alice.id },
        { kind: "user", userId: bruno.id },
      ],
      shares: [5500, 5501],
      payers: [{ participantIndex: 0, amountCents: consistentTotal + 1 }],
      itemAssignments: [{ itemIndex: 0, participantIndex: 0, amountCents: subtotal }],
    };
    expect(
      await expectRpcError(
        callRpc(
          aliceClient,
          "create_expense",
          createArgs(validationGroupId, consistentTotal + 1, payload, {
            expenseType: "itemized",
            feeBps,
          }),
        ),
      ),
    ).toBe("itemized_total_mismatch");
  });

  it("a payer pointing at a guest fails with guest_cannot_pay", async () => {
    const payload = {
      items: [],
      participants: [
        { kind: "user", userId: alice.id },
        { kind: "user", userId: bruno.id },
        { kind: "guest", guestId: null, displayName: "Zé" },
      ],
      shares: [1000, 1000, 1000],
      payers: [{ participantIndex: 2, amountCents: 3000 }],
      itemAssignments: null,
    };
    expect(
      await expectRpcError(
        callRpc(aliceClient, "create_expense", createArgs(validationGroupId, 3000, payload)),
      ),
    ).toBe("guest_cannot_pay");
  });

  it("a repeated participant fails with duplicate_participant", async () => {
    const payload = {
      items: [],
      participants: [
        { kind: "user", userId: alice.id },
        { kind: "user", userId: bruno.id },
        { kind: "user", userId: bruno.id },
      ],
      shares: [1000, 500, 500],
      payers: [{ participantIndex: 0, amountCents: 2000 }],
      itemAssignments: null,
    };
    expect(
      await expectRpcError(
        callRpc(aliceClient, "create_expense", createArgs(validationGroupId, 2000, payload)),
      ),
    ).toBe("duplicate_participant");
  });

  it("accepts an itemized expense whose assignments reconcile per item and persists them", async () => {
    const groupId = await createGroupWithMembers(alice, [bruno]);
    // subtotal 5000, fee 10% = 500, total 5500; assignments cover both items.
    // Fee follows item share: alice 3000 -> +300, bruno 2000 -> +200, so
    // shares must reconcile as items + allocated fee: [3300, 2200].
    const payload = {
      items: [
        {
          description: "Pão de queijo",
          quantityMilliunits: 1000,
          unitPriceCents: 3000,
          totalPriceCents: 3000,
        },
        {
          description: "Café",
          quantityMilliunits: 2000,
          unitPriceCents: 1000,
          totalPriceCents: 2000,
        },
      ],
      participants: [
        { kind: "user", userId: alice.id },
        { kind: "user", userId: bruno.id },
      ],
      shares: [3300, 2200],
      payers: [{ participantIndex: 0, amountCents: 5500 }],
      itemAssignments: [
        { itemIndex: 0, participantIndex: 0, amountCents: 3000 },
        { itemIndex: 1, participantIndex: 1, amountCents: 2000 },
      ],
    };
    const ack = await createExpenseAck(alice, {
      groupId,
      totalCents: 5500,
      expenseType: "itemized",
      serviceFeeBps: 1000,
      payload,
    });
    expect(ack.versionNo).toBe(1);

    const balances = await getBalances(groupId);
    expect(balances.find((row) => row.participant_id === alice.id)?.net_cents).toBe(2200);
    expect(balances.find((row) => row.participant_id === bruno.id)?.net_cents).toBe(-2200);

    const detail = await getExpense(ack.expenseId);
    expect(detail.current.payload.itemAssignments).toEqual([
      { itemIndex: 0, participantIndex: 0, amountCents: 3000 },
      { itemIndex: 1, participantIndex: 1, amountCents: 2000 },
    ]);
  });

  it("more than 50 participants fails with too_many_participants", async () => {
    // Membership is validated after payload validation, so synthetic uuids
    // still reach (and trip) the participant-count rule.
    const fakeIds = Array.from({ length: 51 }, () => crypto.randomUUID());
    const payload = {
      items: [],
      participants: fakeIds.map((userId) => ({ kind: "user", userId })),
      shares: fakeIds.map(() => 0),
      payers: [],
      itemAssignments: null,
    };
    expect(
      await expectRpcError(
        callRpc(aliceClient, "create_expense", createArgs(validationGroupId, 1000, payload)),
      ),
    ).toBe("too_many_participants");
  });

  it("a payload missing the shares key fails with invalid_payload", async () => {
    const payload = {
      items: [],
      participants: [{ kind: "user", userId: alice.id }],
      payers: [{ participantIndex: 0, amountCents: 1000 }],
      itemAssignments: null,
    };
    expect(
      await expectRpcError(
        callRpc(aliceClient, "create_expense", createArgs(validationGroupId, 1000, payload)),
      ),
    ).toBe("invalid_payload");
  });

  it("an item description over 240 code points fails with invalid_payload", async () => {
    const payload = {
      items: [
        {
          description: "R".repeat(241),
          quantityMilliunits: 1000,
          unitPriceCents: 1000,
          totalPriceCents: 1000,
        },
      ],
      participants: [{ kind: "user", userId: alice.id }],
      shares: [1000],
      payers: [{ participantIndex: 0, amountCents: 1000 }],
      itemAssignments: null,
    };
    expect(
      await expectRpcError(
        callRpc(aliceClient, "create_expense", createArgs(validationGroupId, 1000, payload)),
      ),
    ).toBe("invalid_payload");
  });

  it("an item description of exactly 240 code points is accepted on create and edit", async () => {
    const item = {
      description: "R".repeat(240),
      quantityMilliunits: 1000,
      unitPriceCents: 1000,
      totalPriceCents: 1000,
    };
    const payload = {
      items: [item],
      participants: [{ kind: "user", userId: alice.id }],
      shares: [1000],
      payers: [{ participantIndex: 0, amountCents: 1000 }],
      itemAssignments: null,
    };
    const created = await callRpc(
      aliceClient,
      "create_expense",
      createArgs(validationGroupId, 1000, payload),
    );
    expect(created.error).toBeNull();
    const ack = expenseAck("create_expense", created.data);

    const longer = { ...payload, items: [{ ...item, description: `${item.description}R` }] };
    expect(
      await expectRpcError(
        callRpc(aliceClient, "edit_expense", editArgs(ack.expenseId, ack.versionNo, 1000, longer)),
      ),
    ).toBe("invalid_payload");

    const edited = await callRpc(
      aliceClient,
      "edit_expense",
      editArgs(ack.expenseId, ack.versionNo, 1000, payload),
    );
    expect(edited.error).toBeNull();
  });

  it("an item description boundary counts code points, not utf-16 units", async () => {
    const item = {
      description: "😀".repeat(240),
      quantityMilliunits: 1000,
      unitPriceCents: 1000,
      totalPriceCents: 1000,
    };
    const payload = {
      items: [item],
      participants: [{ kind: "user", userId: alice.id }],
      shares: [1000],
      payers: [{ participantIndex: 0, amountCents: 1000 }],
      itemAssignments: null,
    };
    const created = await callRpc(
      aliceClient,
      "create_expense",
      createArgs(validationGroupId, 1000, payload),
    );
    expect(created.error).toBeNull();

    const longer = { ...payload, items: [{ ...item, description: "😀".repeat(241) }] };
    expect(
      await expectRpcError(
        callRpc(aliceClient, "create_expense", createArgs(validationGroupId, 1000, longer)),
      ),
    ).toBe("invalid_payload");
  });

  it("rejects a JSON quantity with a fractional representation", async () => {
    const payload = `{"items":[{"description":"Item","quantityMilliunits":1000.0,"unitPriceCents":100,"totalPriceCents":100}],"participants":[{"kind":"user","userId":"${alice.id}"}],"shares":[100],"payers":[{"participantIndex":0,"amountCents":100}],"itemAssignments":null}`;
    const error = await withPg(async (client) => {
      try {
        await client.query(
          "select public.validate_expense_payload($1::jsonb, 'itemized'::public.expense_type, 100, 0, 0)",
          [payload],
        );
        return null;
      } catch (caught: unknown) {
        return caught instanceof Error ? caught : new Error(String(caught));
      }
    });
    expect(error?.message).toBe("invalid_payload");
  });

  it("more than 5000 itemAssignments fails with invalid_payload", async () => {
    const payload = {
      items: [
        {
          description: "Item único",
          quantityMilliunits: 1000,
          unitPriceCents: 1,
          totalPriceCents: 1,
        },
      ],
      participants: [
        { kind: "user", userId: alice.id },
        { kind: "user", userId: bruno.id },
      ],
      shares: [1, 0],
      payers: [{ participantIndex: 0, amountCents: 1 }],
      itemAssignments: Array.from({ length: 5001 }, () => ({
        itemIndex: 0,
        participantIndex: 0,
        amountCents: 0,
      })),
    };
    expect(
      await expectRpcError(
        callRpc(aliceClient, "create_expense", createArgs(validationGroupId, 1, payload, {
          expenseType: "itemized",
        })),
      ),
    ).toBe("invalid_payload");
  });

  it("duplicate (itemIndex, participantIndex) assignments fail with invalid_payload", async () => {
    const payload = {
      items: [
        {
          description: "Jantar",
          quantityMilliunits: 1000,
          unitPriceCents: 2000,
          totalPriceCents: 2000,
        },
      ],
      participants: [
        { kind: "user", userId: alice.id },
        { kind: "user", userId: bruno.id },
      ],
      shares: [2000, 0],
      payers: [{ participantIndex: 0, amountCents: 2000 }],
      itemAssignments: [
        { itemIndex: 0, participantIndex: 0, amountCents: 1200 },
        { itemIndex: 0, participantIndex: 0, amountCents: 800 },
      ],
    };
    expect(
      await expectRpcError(
        callRpc(aliceClient, "create_expense", createArgs(validationGroupId, 2000, payload, {
          expenseType: "itemized",
        })),
      ),
    ).toBe("invalid_payload");
  });

  it("an item with no assignments fails with invalid_payload", async () => {
    const payload = {
      items: [
        {
          description: "Pão",
          quantityMilliunits: 1000,
          unitPriceCents: 1000,
          totalPriceCents: 1000,
        },
        {
          description: "Café",
          quantityMilliunits: 2000,
          unitPriceCents: 1000,
          totalPriceCents: 2000,
        },
      ],
      participants: [
        { kind: "user", userId: alice.id },
        { kind: "user", userId: bruno.id },
      ],
      shares: [3000, 0],
      payers: [{ participantIndex: 0, amountCents: 3000 }],
      itemAssignments: [{ itemIndex: 0, participantIndex: 0, amountCents: 1000 }],
    };
    expect(
      await expectRpcError(
        callRpc(aliceClient, "create_expense", createArgs(validationGroupId, 3000, payload, {
          expenseType: "itemized",
        })),
      ),
    ).toBe("invalid_payload");
  });

  it("an unclaimed guest is materialized with a filled guestId and shows up as a guest balance", async () => {
    const groupId = await createGroupWithMembers(alice, [bruno]);
    const payload = {
      items: [],
      participants: [
        { kind: "user", userId: alice.id },
        { kind: "guest", guestId: null, displayName: "Zé" },
      ],
      shares: [1500, 1500],
      payers: [{ participantIndex: 0, amountCents: 3000 }],
      itemAssignments: null,
    };
    const ack = await createExpenseAck(alice, {
      groupId,
      totalCents: 3000,
      payload,
    });

    const balances = await getBalances(groupId);
    const guestRow = balances.find(
      (row) => row.kind === "guest" && row.participant_id !== alice.id,
    );
    expect(guestRow).toBeDefined();
    expect(guestRow?.net_cents).toBe(-1500);
    expect(balances.find((row) => row.participant_id === alice.id)?.net_cents).toBe(1500);

    const detail = await getExpense(ack.expenseId);
    const guestParticipant = detail.participants[1];
    expect(guestParticipant?.kind).toBe("guest");
    expect(guestParticipant?.guest?.displayName).toBe("Zé");
    expect(guestParticipant?.guest?.claimedBy).toBeNull();
    expect(guestParticipant?.guest?.claimLinkGeneration).toBe(0);
    const guestRef = detail.current.payload.participants[1];
    if (guestRef.kind !== "guest") {
      throw new Error("expected the second payload participant to be a guest");
    }
    expect(typeof guestRef.guestId).toBe("string");
  });

  describe("item icons", () => {
    function iconPayload(firstItemIcon: unknown): Record<string, unknown> {
      return {
        items: [
          {
            description: "Chopp",
            quantityMilliunits: 2000,
            unitPriceCents: 1200,
            totalPriceCents: 2400,
            icon: firstItemIcon,
          },
          {
            description: "Porção da casa",
            quantityMilliunits: 1000,
            unitPriceCents: 3600,
            totalPriceCents: 3600,
          },
        ],
        participants: [{ kind: "user", userId: alice.id }],
        shares: [6000],
        payers: [{ participantIndex: 0, amountCents: 6000 }],
        itemAssignments: [
          { itemIndex: 0, participantIndex: 0, amountCents: 2400 },
          { itemIndex: 1, participantIndex: 0, amountCents: 3600 },
        ],
      };
    }

    it("stores the icon of a classified item and none for an unclassified one", async () => {
      const groupId = await createGroupWithMembers(alice, [], "Ícones");

      const ack = await createExpenseAck(alice, {
        groupId,
        totalCents: 6000,
        expenseType: "itemized",
        payload: iconPayload("beer"),
      });

      const detail = await getExpense(ack.expenseId);
      expect(detail.current.payload.items.map((item) => item.icon)).toEqual(["beer", undefined]);
      expect(Object.keys(detail.current.payload.items[1])).not.toContain("icon");
    });

    it("stores an icon key this build does not know and keeps it through an edit", async () => {
      const groupId = await createGroupWithMembers(alice, [], "Ícones");

      const ack = await createExpenseAck(alice, {
        groupId,
        totalCents: 6000,
        expenseType: "itemized",
        payload: iconPayload("caviar"),
      });

      const detail = await getExpense(ack.expenseId);
      expect(detail.current.payload.items.map((item) => item.icon)).toEqual(["caviar", undefined]);
      expect(Object.keys(detail.current.payload.items[0])).toContain("icon");

      const { error } = await callRpc(aliceClient, "edit_expense", {
        p_expense_id: ack.expenseId,
        p_expected_version_no: ack.versionNo,
        p_occurred_on: OCCURRED_ON,
        p_title: "Despesa teste",
        p_merchant_name: null,
        p_expense_type: "itemized",
        p_total_cents: 6000,
        p_service_fee_bps: 0,
        p_fixed_fee_cents: 0,
        p_payload: iconPayload("caviar"),
      });
      expect(error).toBeNull();

      const edited = await getExpense(ack.expenseId);
      expect(edited.current.payload.items.map((item) => item.icon)).toEqual(["caviar", undefined]);
    });

    it("rejects a malformed icon key, including null and non-string icons", async () => {
      for (const icon of ["Pizza", "", "pizza grande", "../beer", "a".repeat(33), null, 3]) {
        expect(
          await expectRpcError(
            callRpc(
              aliceClient,
              "create_expense",
              createArgs(validationGroupId, 6000, iconPayload(icon), { expenseType: "itemized" }),
            ),
          ),
        ).toBe("invalid_payload");
      }
    });
  });

  it("a guest participant without a name fails with invalid_payload on create", async () => {
    const omitted = {
      items: [],
      participants: [
        { kind: "user", userId: alice.id },
        { kind: "guest", guestId: null },
      ],
      shares: [1500, 1500],
      payers: [{ participantIndex: 0, amountCents: 3000 }],
      itemAssignments: null,
    };
    expect(
      await expectRpcError(
        callRpc(aliceClient, "create_expense", createArgs(validationGroupId, 3000, omitted)),
      ),
    ).toBe("invalid_payload");

    const nulled = {
      ...omitted,
      participants: [
        { kind: "user", userId: alice.id },
        { kind: "guest", guestId: null, displayName: null },
      ],
    };
    expect(
      await expectRpcError(
        callRpc(aliceClient, "create_expense", createArgs(validationGroupId, 3000, nulled)),
      ),
    ).toBe("invalid_payload");
  });

  it("a user participant with a missing or malformed userId fails with invalid_payload and keeps the version", async () => {
    const groupId = await createGroupWithMembers(alice, [bruno]);
    const bill = {
      items: [],
      participants: [
        { kind: "user", userId: alice.id },
        { kind: "guest", guestId: null, displayName: "Zé" },
      ],
      shares: [500, 500],
      payers: [{ participantIndex: 0, amountCents: 1000 }],
      itemAssignments: null,
    };
    const ack = await createExpenseAck(alice, { groupId, totalCents: 1000, payload: bill });

    const zeroShare = {
      ...bill,
      participants: [
        { kind: "user", userId: alice.id },
        { kind: "user" },
      ],
      shares: [1000, 0],
    };
    expect(
      await expectRpcError(
        callRpc(aliceClient, "edit_expense", editArgs(ack.expenseId, ack.versionNo, 1000, zeroShare)),
      ),
    ).toBe("invalid_payload");

    const halfPayer = {
      ...bill,
      participants: [
        { kind: "user", userId: alice.id },
        { kind: "user" },
      ],
      payers: [
        { participantIndex: 0, amountCents: 500 },
        { participantIndex: 1, amountCents: 500 },
      ],
    };
    expect(
      await expectRpcError(
        callRpc(aliceClient, "edit_expense", editArgs(ack.expenseId, ack.versionNo, 1000, halfPayer)),
      ),
    ).toBe("invalid_payload");

    const malformed = {
      ...bill,
      participants: [
        { kind: "user", userId: alice.id },
        { kind: "user", userId: "nao-e-um-uuid" },
      ],
    };
    expect(
      await expectRpcError(
        callRpc(aliceClient, "edit_expense", editArgs(ack.expenseId, ack.versionNo, 1000, malformed)),
      ),
    ).toBe("invalid_payload");

    expect(
      await expectRpcError(
        callRpc(aliceClient, "create_expense", createArgs(validationGroupId, 1000, malformed)),
      ),
    ).toBe("invalid_payload");

    const expense = await withPg(async (pg) =>
      (
        await pg.query<{ current_version_no: number }>(
          "SELECT current_version_no FROM public.expenses WHERE id = $1",
          [ack.expenseId],
        )
      ).rows[0],
    );
    expect(expense.current_version_no).toBe(1);
  });

  it("an edit that drops an existing guest's name fails with invalid_payload and keeps the bill editable", async () => {
    const groupId = await createGroupWithMembers(alice, [bruno]);
    const named = {
      items: [],
      participants: [
        { kind: "user", userId: alice.id },
        { kind: "guest", guestId: null, displayName: "Zé" },
      ],
      shares: [1500, 1500],
      payers: [{ participantIndex: 0, amountCents: 3000 }],
      itemAssignments: null,
    };
    const ack = await createExpenseAck(alice, { groupId, totalCents: 3000, payload: named });

    const detail = await getExpense(ack.expenseId);
    const guestRef = detail.current.payload.participants[1];
    if (guestRef.kind !== "guest") {
      throw new Error("expected the second payload participant to be a guest");
    }
    const { guestId } = guestRef;

    const omitted = {
      ...named,
      participants: [
        { kind: "user", userId: alice.id },
        { kind: "guest", guestId },
      ],
    };
    expect(
      await expectRpcError(
        callRpc(aliceClient, "edit_expense", editArgs(ack.expenseId, ack.versionNo, 3000, omitted)),
      ),
    ).toBe("invalid_payload");

    const nulled = {
      ...named,
      participants: [
        { kind: "user", userId: alice.id },
        { kind: "guest", guestId, displayName: null },
      ],
    };
    expect(
      await expectRpcError(
        callRpc(aliceClient, "edit_expense", editArgs(ack.expenseId, ack.versionNo, 3000, nulled)),
      ),
    ).toBe("invalid_payload");

    const renamed = {
      ...named,
      participants: [
        { kind: "user", userId: alice.id },
        { kind: "guest", guestId, displayName: "Zé Cardoso" },
      ],
    };
    const edited = await callRpc(
      aliceClient,
      "edit_expense",
      editArgs(ack.expenseId, ack.versionNo, 3000, renamed),
    );
    expect(edited.error).toBeNull();
    expect(expenseAck("edit_expense", edited.data).versionNo).toBe(2);
  });
});

describe("authored split method", () => {
  it("round-trips the method the author chose", async () => {
    if (!isIntegrationTestReady) return;
    const groupId = await createGroupWithMembers(alice, [bruno], "Método");
    const payload = equalSplitPayload([alice.id, bruno.id], 10000) as Record<string, unknown>;

    const ack = await createExpense(alice, {
      groupId,
      totalCents: 10000,
      occurredOn: OCCURRED_ON,
      payload: { ...payload, splitMethod: "percentage" },
    });

    const detail = await getExpense(ack.expenseId);
    expect(detail.current.payload.splitMethod).toBe("percentage");
  });

  it("accepts a payload written before the method existed", async () => {
    if (!isIntegrationTestReady) return;
    const groupId = await createGroupWithMembers(alice, [bruno], "Sem método");

    const ack = await createExpense(alice, {
      groupId,
      totalCents: 8000,
      occurredOn: OCCURRED_ON,
      payload: equalSplitPayload([alice.id, bruno.id], 8000),
    });

    const detail = await getExpense(ack.expenseId);
    expect(detail.current.payload.splitMethod ?? null).toBeNull();
  });

  it("rejects a method the division controls cannot produce", async () => {
    if (!isIntegrationTestReady) return;
    const payload = {
      ...(equalSplitPayload([alice.id], 1000) as Record<string, unknown>),
      splitMethod: "weighted",
    };
    expect(
      await expectRpcError(
        callRpc(aliceClient, "create_expense", createArgs(validationGroupId, 1000, payload)),
      ),
    ).toBe("invalid_payload");
  });
});

describe("create_expense_with_group", () => {
  function args(clientId: string, payload: unknown, overrides: Record<string, unknown> = {}) {
    return {
      p_client_id: clientId,
      p_group_name: "Viagem",
      p_member_ids: [bruno.id],
      p_occurred_on: OCCURRED_ON,
      p_title: "Jantar",
      p_merchant_name: "Cantina",
      p_expense_type: "single_amount",
      p_total_cents: 10000,
      p_service_fee_bps: 0,
      p_fixed_fee_cents: 0,
      p_payload: payload,
      p_chave_acesso: null,
      ...overrides,
    };
  }

  it("creates the group and its first expense together", async () => {
    if (!isIntegrationTestReady) return;
    const clientId = crypto.randomUUID();
    const payload = equalSplitPayload([alice.id, bruno.id], 10000);

    const { data, error } = await callRpc(
      aliceClient,
      "create_expense_with_group",
      args(clientId, payload),
    );
    expect(error).toBeNull();
    const ack = expenseAck("create_expense_with_group", data);

    expect(ack.groupId).toBeTruthy();
    expect(ack.expenseId).toBeTruthy();

    const row = await withPg((pg) =>
      pg.query("select group_id, status from expenses where id = $1", [ack.expenseId]),
    );
    expect(row.rows[0].group_id).toBe(ack.groupId);
    expect(row.rows[0].status).toBe("active");
  });

  it("leaves no group behind when the expense is invalid", async () => {
    if (!isIntegrationTestReady) return;
    const before = await withPg((pg) =>
      pg.query("select count(*)::int as n from groups where creator_id = $1", [alice.id]),
    );

    // Shares that do not add up to the total: create_expense rejects this.
    const badPayload = {
      items: [],
      participants: [
        { kind: "user", userId: alice.id },
        { kind: "user", userId: bruno.id },
      ],
      shares: [4000, 4000],
      payers: [{ participantIndex: 0, amountCents: 10000 }],
      itemAssignments: null,
    };

    expect(
      await expectRpcError(
        callRpc(aliceClient, "create_expense_with_group", args(crypto.randomUUID(), badPayload)),
      ),
    ).toBe("share_total_mismatch");

    const after = await withPg((pg) =>
      pg.query("select count(*)::int as n from groups where creator_id = $1", [alice.id]),
    );
    expect(after.rows[0].n).toBe(before.rows[0].n);
  });

  it("refuses more than 50 member ids and leaves no group behind", async () => {
    if (!isIntegrationTestReady) return;
    const before = await withPg((pg) =>
      pg.query("select count(*)::int as n from groups where creator_id = $1", [alice.id]),
    );

    expect(
      await expectRpcError(
        callRpc(
          aliceClient,
          "create_expense_with_group",
          args(crypto.randomUUID(), equalSplitPayload([alice.id, bruno.id], 10000), {
            p_member_ids: Array.from({ length: 51 }, () => crypto.randomUUID()),
          }),
        ),
      ),
    ).toBe("invalid_argument");

    const after = await withPg((pg) =>
      pg.query("select count(*)::int as n from groups where creator_id = $1", [alice.id]),
    );
    expect(after.rows[0].n).toBe(before.rows[0].n);
  });

  it("returns the original pair when the same client id is replayed", async () => {
    if (!isIntegrationTestReady) return;
    const clientId = crypto.randomUUID();
    const payload = equalSplitPayload([alice.id, bruno.id], 10000);

    const first = expenseAck(
      "create_expense_with_group",
      (
        await callRpc(
          aliceClient,
          "create_expense_with_group",
          args(clientId, payload),
        )
      ).data,
    );
    const replay = expenseAck(
      "create_expense_with_group",
      (
        await callRpc(
          aliceClient,
          "create_expense_with_group",
          args(clientId, payload),
        )
      ).data,
    );

    expect(replay.expenseId).toBe(first.expenseId);
    expect(replay.groupId).toBe(first.groupId);

    const groups = await withPg((pg) =>
      pg.query("select count(*)::int as n from groups where id = $1", [first.groupId]),
    );
    expect(groups.rows[0].n).toBe(1);
  });

  it("refuses to replay another member's expense", async () => {
    if (!isIntegrationTestReady) return;
    const clientId = crypto.randomUUID();
    const payload = equalSplitPayload([alice.id, bruno.id], 10000);
    await callRpc(aliceClient, "create_expense_with_group", args(clientId, payload));

    // The outsider holds the same client id but no membership.
    expect(
      await expectRpcError(
        callRpc(
          authenticateAs(outsider),
          "create_expense_with_group",
          args(clientId, equalSplitPayload([outsider.id], 10000), {
            p_member_ids: [],
            p_payload: equalSplitPayload([outsider.id], 10000),
          }),
        ),
      ),
    ).toBe("not_a_member");
  });
});

describe("P7 decline metadata and restoration denial", () => {
  type DeclineParticipants = {
    participants: Array<{ kind: string; userId?: string; guestId?: string | null; displayName?: string }>;
  };

  function paidSplitPayload(userIds: string[], totalCents: number, ...payers: Array<[number, number]>) {
    const share = Math.floor(totalCents / userIds.length);
    return {
      items: [],
      participants: userIds.map((userId) => ({ kind: "user", userId })),
      shares: userIds.map(() => share),
      payers: payers.map(([participantIndex, amountCents]) => ({ participantIndex, amountCents })),
      itemAssignments: null,
    };
  }

  async function declineState(expenseId: string) {
    return withPg(async (pg) => {
      const expense = await pg.query<{
        status: string; deleted_by: string | null; declined_user_ids: string[]; current_version_no: number;
      }>(
        "SELECT status, deleted_by, declined_user_ids, current_version_no FROM public.expenses WHERE id = $1",
        [expenseId],
      );
      const versions = await pg.query<{ payload: DeclineParticipants }>(
        "SELECT payload FROM public.expense_versions WHERE expense_id = $1 ORDER BY version_no",
        [expenseId],
      );
      return { expense: expense.rows[0], versions: versions.rows };
    });
  }

  function membershipCount(groupId: string, userIds: string[]) {
    return withPg(async (pg) => {
      const { rows } = await pg.query<{ count: number }>(
        "SELECT count(*)::int as count FROM public.group_members WHERE group_id = $1 AND user_id = ANY($2::uuid[])",
        [groupId, userIds],
      );
      return rows[0].count;
    });
  }

  async function expenseDetail(client: SupabaseClient, expenseId: string) {
    const detailRpc = await callRpc(client, "get_expense", { p_expense_id: expenseId });
    expect(detailRpc.error).toBeNull();
    return decodeRpcData("get_expense", detailRpc.data, decodeExpenseDetail);
  }

  const userNet = (
    balances: Array<{ kind: string; participant_id: string; net_cents: number }>, userId: string,
  ) => balances.find((row) => row.kind === "user" && row.participant_id === userId)?.net_cents;

  it("converts the invited decliner's share into a guest and keeps the bill", async () => {
    if (!isIntegrationTestReady) return;
    const [owner, accepted, invitee] = await createTestUsers(3);
    const ownerClient = authenticateAs(owner);
    const inviteeClient = authenticateAs(invitee);

    const { groupId } = await createGroup(owner, "P7 Single", [accepted.id, invitee.id]);
    await acceptInvitation(accepted, groupId);
    const { expenseId } = await createExpense(owner, {
      groupId,
      totalCents: 30000,
      payload: equalSplitPayload([owner.id, accepted.id, invitee.id], 30000),
    });

    const { error: declineError } = await inviteeClient.rpc("decline_invitation", {
      p_group_id: groupId,
    });
    expect(declineError).toBeNull();

    const afterDecline = await declineState(expenseId);
    expect(afterDecline.expense.status).toBe("active");
    expect(afterDecline.expense.current_version_no).toBe(2);
    expect(afterDecline.expense.declined_user_ids).toEqual([]);
    expect(await membershipCount(groupId, [invitee.id])).toBe(0);
    const guestNames = (
      await withPg(async (pg) =>
        pg.query<{ display_name: string }>(
          "SELECT display_name FROM public.guests WHERE expense_id = $1",
          [expenseId],
        )
      )
    ).rows.map((row) => row.display_name);
    expect(guestNames).toEqual([invitee.name]);
    expect(afterDecline.versions[1]?.payload?.participants?.[0]).toEqual({ kind: "user", userId: owner.id });
    expect(afterDecline.versions[1]?.payload?.participants?.[1]).toEqual({ kind: "user", userId: accepted.id });
    expect(afterDecline.versions[1]?.payload?.participants?.[2]?.kind).toBe("guest");
    expect(afterDecline.versions[1]?.payload?.participants?.[2]?.displayName).toBe(invitee.name);

    const balances = await getBalances(groupId);
    expect(userNet(balances, owner.id)).toBe(20000);
    expect(userNet(balances, accepted.id)).toBe(-10000);
    expect(balances.find((row) => row.kind === "guest")?.net_cents).toBe(-10000);

    const detail = await expenseDetail(ownerClient, expenseId);
    expect(detail.expense.status).toBe("active");
    expect(detail.expense.currentVersionNo).toBe(2);
    expect(detail.current.versionNo).toBe(2);
    expect(detail.current.payload.participants[2]).toMatchObject({
      kind: "guest", displayName: invitee.name,
    });

    const { error: inviteErr } = await ownerClient.rpc("invite_member", {
      p_group_id: groupId,
      p_user_id: invitee.id,
    });
    expect(inviteErr).toBeNull();
    const { error: secondDeclineError } = await inviteeClient.rpc("decline_invitation", {
      p_group_id: groupId,
    });
    expect(secondDeclineError).toBeNull();

    const afterSecondDecline = await declineState(expenseId);
    expect(afterSecondDecline.expense.status).toBe("active");
    expect(afterSecondDecline.expense.current_version_no).toBe(2);
    expect(afterSecondDecline.versions).toHaveLength(2);
  });

  it("voids the bill when the decliner is a payer and keeps the restoration denial", async () => {
    if (!isIntegrationTestReady) return;
    const [owner, invitee] = await createTestUsers(2);
    const ownerClient = authenticateAs(owner);
    const inviteeClient = authenticateAs(invitee);

    const { groupId } = await createGroup(owner, "P7 Payer Decline", [invitee.id]);
    const { expenseId } = await createExpense(owner, {
      groupId,
      totalCents: 2000,
      payload: paidSplitPayload([owner.id, invitee.id], 2000, [0, 1200], [1, 800]),
    });

    const { error: declineError } = await inviteeClient.rpc("decline_invitation", {
      p_group_id: groupId,
    });
    expect(declineError).toBeNull();

    const row = await declineState(expenseId);
    expect(row.expense.status).toBe("deleted");
    expect(row.expense.deleted_by).toBe(invitee.id);
    expect(row.expense.declined_user_ids).toEqual([invitee.id]);
    expect(row.expense.current_version_no).toBe(1);

    const err = await expectRpcError(
      callRpc(ownerClient, "restore_expense", { p_expense_id: expenseId }),
    );
    expect(err).toBe("invitation_not_accepted");

    const balances = await getBalances(groupId);
    expect(balances).toHaveLength(0);
  });

  it("converts every invited decliner's share on its own version", async () => {
    if (!isIntegrationTestReady) return;
    const [owner, invitee1, invitee2] = await createTestUsers(3);
    const c1 = authenticateAs(invitee1);
    const c2 = authenticateAs(invitee2);

    const { groupId } = await createGroup(owner, "P7 Dual", [invitee1.id, invitee2.id]);
    const { expenseId } = await createExpense(owner, {
      groupId,
      totalCents: 3000,
      payload: equalSplitPayload([owner.id, invitee1.id, invitee2.id], 3000),
    });

    const { error: d1Err } = await c1.rpc("decline_invitation", { p_group_id: groupId });
    expect(d1Err).toBeNull();
    const { error: d2Err } = await c2.rpc("decline_invitation", { p_group_id: groupId });
    expect(d2Err).toBeNull();

    const result = await declineState(expenseId);
    expect(result.expense.status).toBe("active");
    expect(result.expense.current_version_no).toBe(3);
    expect(result.expense.declined_user_ids).toEqual([]);
    expect(result.versions[1]?.payload?.participants?.[1]?.kind).toBe("guest");
    expect(result.versions[1]?.payload?.participants?.[1]?.displayName).toBe(invitee1.name);
    expect(result.versions[1]?.payload?.participants?.[2]).toEqual({ kind: "user", userId: invitee2.id });
    expect(result.versions[2]?.payload?.participants?.[1]?.kind).toBe("guest");
    expect(result.versions[2]?.payload?.participants?.[2]?.kind).toBe("guest");

    const balances = await getBalances(groupId);
    expect(userNet(balances, owner.id)).toBe(2000);
    expect(balances.filter((row) => row.kind === "guest")).toHaveLength(2);
  });

  it("keeps a manually deleted bill deleted and restores it with the guest share", async () => {
    if (!isIntegrationTestReady) return;
    const [owner, invitee] = await createTestUsers(2);
    const ownerClient = authenticateAs(owner);
    const inviteeClient = authenticateAs(invitee);

    const { groupId } = await createGroup(owner, "P7 Manual Then Decline", [invitee.id]);
    const { expenseId } = await createExpense(owner, {
      groupId,
      totalCents: 2000,
      payload: equalSplitPayload([owner.id, invitee.id], 2000),
    });

    const { error: delErr } = await callRpc(ownerClient, "delete_expense", {
      p_expense_id: expenseId,
    });
    expect(delErr).toBeNull();

    const ledgerVersionBefore = (
      await withPg(async (pg) =>
        pg.query<{ ledger_version: number }>(
          "SELECT ledger_version::int FROM public.groups WHERE id = $1",
          [groupId],
        )
      )
    ).rows[0].ledger_version;

    const { error: decErr } = await inviteeClient.rpc("decline_invitation", {
      p_group_id: groupId,
    });
    expect(decErr).toBeNull();

    const ledgerVersionAfter = (
      await withPg(async (pg) =>
        pg.query<{ ledger_version: number }>(
          "SELECT ledger_version::int FROM public.groups WHERE id = $1",
          [groupId],
        )
      )
    ).rows[0].ledger_version;
    expect(ledgerVersionAfter).toBe(ledgerVersionBefore + 2);

    const afterDecline = await declineState(expenseId);
    expect(afterDecline.expense.status).toBe("deleted");
    expect(afterDecline.expense.deleted_by).toBe(owner.id);
    expect(afterDecline.expense.declined_user_ids).toEqual([]);
    expect(afterDecline.expense.current_version_no).toBe(2);
    expect(afterDecline.versions[1]?.payload?.participants?.[1]?.kind).toBe("guest");
    expect(afterDecline.versions[1]?.payload?.participants?.[1]?.displayName).toBe(invitee.name);

    const { error: restoreErr } = await callRpc(ownerClient, "restore_expense", {
      p_expense_id: expenseId,
    });
    expect(restoreErr).toBeNull();

    const balances = await getBalances(groupId);
    expect(userNet(balances, owner.id)).toBe(1000);
    expect(balances.find((row) => row.kind === "guest")?.net_cents).toBe(-1000);
  });

  it("heals a bill voided by the old decline once the decliner converts", async () => {
    if (!isIntegrationTestReady) return;
    const [owner, invitee] = await createTestUsers(2);
    const ownerClient = authenticateAs(owner);
    const inviteeClient = authenticateAs(invitee);

    const { groupId } = await createGroup(owner, "P7 Legacy Void", [invitee.id]);
    const { expenseId } = await createExpense(owner, {
      groupId,
      totalCents: 2000,
      payload: equalSplitPayload([owner.id, invitee.id], 2000),
    });

    await withPg(async (pg) => {
      await pg.query(
        "UPDATE public.expenses SET status = 'deleted', deleted_at = now(), deleted_by = $2, declined_user_ids = ARRAY[$2]::uuid[] WHERE id = $1",
        [expenseId, invitee.id],
      );
      await pg.query(
        "DELETE FROM public.group_members WHERE group_id = $1 AND user_id = $2",
        [groupId, invitee.id],
      );
    });

    const { error: inviteErr } = await ownerClient.rpc("invite_member", {
      p_group_id: groupId,
      p_user_id: invitee.id,
    });
    expect(inviteErr).toBeNull();

    const { error: declineError } = await inviteeClient.rpc("decline_invitation", {
      p_group_id: groupId,
    });
    expect(declineError).toBeNull();

    const afterDecline = await declineState(expenseId);
    expect(afterDecline.expense.status).toBe("deleted");
    expect(afterDecline.expense.deleted_by).toBe(invitee.id);
    expect(afterDecline.expense.declined_user_ids).toEqual([]);
    expect(afterDecline.expense.current_version_no).toBe(2);
    expect(afterDecline.versions[1]?.payload?.participants?.[0]).toEqual({ kind: "user", userId: owner.id });
    expect(afterDecline.versions[1]?.payload?.participants?.[1]?.kind).toBe("guest");
    expect(afterDecline.versions[1]?.payload?.participants?.[1]?.displayName).toBe(invitee.name);

    const { error: restoreErr } = await callRpc(ownerClient, "restore_expense", {
      p_expense_id: expenseId,
    });
    expect(restoreErr).toBeNull();

    const balances = await getBalances(groupId);
    expect(userNet(balances, owner.id)).toBe(1000);
    expect(balances.find((row) => row.kind === "guest")?.net_cents).toBe(-1000);
  });

  it("voids for the payer invitee and converts the other invitee on the same bill", async () => {
    if (!isIntegrationTestReady) return;
    const [owner, payerInvitee, otherInvitee] = await createTestUsers(3);

    const { groupId } = await createGroup(owner, "P7 Mixed Invitees", [
      payerInvitee.id,
      otherInvitee.id,
    ]);
    const { expenseId } = await createExpense(owner, {
      groupId,
      totalCents: 3000,
      payload: paidSplitPayload(
        [owner.id, payerInvitee.id, otherInvitee.id],
        3000,
        [0, 1500],
        [1, 1500],
      ),
    });

    const { error: payerDeclineError } = await authenticateAs(payerInvitee).rpc(
      "decline_invitation",
      { p_group_id: groupId },
    );
    expect(payerDeclineError).toBeNull();

    const { error: otherDeclineError } = await authenticateAs(otherInvitee).rpc(
      "decline_invitation",
      { p_group_id: groupId },
    );
    expect(otherDeclineError).toBeNull();

    const finalState = await declineState(expenseId);
    expect(finalState.expense.status).toBe("deleted");
    expect(finalState.expense.deleted_by).toBe(payerInvitee.id);
    expect(finalState.expense.declined_user_ids).toEqual([payerInvitee.id]);
    expect(finalState.expense.current_version_no).toBe(2);
    expect(await membershipCount(groupId, [payerInvitee.id, otherInvitee.id])).toBe(0);
    expect(finalState.versions[1]?.payload?.participants?.[0]).toEqual({ kind: "user", userId: owner.id });
    expect(finalState.versions[1]?.payload?.participants?.[1]).toEqual({ kind: "user", userId: payerInvitee.id });
    expect(finalState.versions[1]?.payload?.participants?.[2]).toMatchObject({
      kind: "guest", displayName: otherInvitee.name,
    });

    const balances = await getBalances(groupId);
    expect(balances).toHaveLength(0);
  });

  it("settled-departure delete needs the reinvite escape but restoration preserves historical participants", async () => {
    if (!isIntegrationTestReady) return;
    const [owner, member] = await createTestUsers(2);
    const ownerClient = authenticateAs(owner);
    const memberClient = authenticateAs(member);

    const { groupId } = await createGroup(owner, "P7 Settled Departure", [member.id]);
    await acceptInvitation(member, groupId);

    const { expenseId } = await createExpense(owner, {
      groupId,
      totalCents: 2000,
      payload: equalSplitPayload([owner.id, member.id], 2000),
    });

    // Member settles debt
    const { error: setErr } = await memberClient.rpc("record_settlement", {
      p_operation_id: crypto.randomUUID(),
      p_group_id: groupId,
      p_from_user_id: member.id,
      p_to_user_id: owner.id,
      p_amount_cents: 1000,
    });
    expect(setErr).toBeNull();

    // Member leaves group normally (zero balance)
    const { error: leaveErr } = await memberClient.rpc("leave_group", {
      p_group_id: groupId,
    });
    expect(leaveErr).toBeNull();

    // Deleting the bill would move the departed member from zero to owed.
    const delErr = await expectRpcError(
      callRpc(ownerClient, "delete_expense", {
        p_expense_id: expenseId,
      }),
    );
    expect(delErr).toBe("former_member_balance");

    // Documented escape: reinvite, accept, then delete and restore in their
    // presence; the historical participants survive the round-trip.
    const { error: inviteErr } = await ownerClient.rpc("invite_member", {
      p_group_id: groupId,
      p_user_id: member.id,
    });
    expect(inviteErr).toBeNull();
    const { error: acceptErr } = await memberClient.rpc("accept_invitation", {
      p_group_id: groupId,
    });
    expect(acceptErr).toBeNull();

    const { error: deleteErr } = await callRpc(ownerClient, "delete_expense", {
      p_expense_id: expenseId,
    });
    expect(deleteErr).toBeNull();

    // Owner restores the expense: historical participant without decline restores fine!
    const { error: restoreErr } = await callRpc(ownerClient, "restore_expense", {
      p_expense_id: expenseId,
    });
    expect(restoreErr).toBeNull();

    const row = await withPg(async (pg) => {
      const { rows } = await pg.query<{ user_id: string }>(
        "SELECT user_id FROM public.current_expense_participants WHERE expense_id = $1 ORDER BY user_id",
        [expenseId],
      );
      return rows;
    });
    expect(row.map((r) => r.user_id).sort()).toEqual([owner.id, member.id].sort());

    // The round-trip zeroes the ledger again, so the member can leave again.
    const { error: releaveErr } = await memberClient.rpc("leave_group", {
      p_group_id: groupId,
    });
    expect(releaveErr).toBeNull();
  });


  it("records and dedupes a payer decliner across repeated declines", async () => {
    if (!isIntegrationTestReady) return;
    const [owner, invitee] = await createTestUsers(2);
    const ownerClient = authenticateAs(owner);
    const inviteeClient = authenticateAs(invitee);

    const { groupId } = await createGroup(owner, "P7 Dedup", [invitee.id]);
    const { expenseId } = await createExpense(owner, {
      groupId,
      totalCents: 2000,
      payload: paidSplitPayload([owner.id, invitee.id], 2000, [0, 1000], [1, 1000]),
    });

    const { error: firstErr } = await inviteeClient.rpc("decline_invitation", {
      p_group_id: groupId,
    });
    expect(firstErr).toBeNull();

    const firstDeclineRow = await declineState(expenseId);
    expect(firstDeclineRow.expense.status).toBe("deleted");
    expect(firstDeclineRow.expense.declined_user_ids).toEqual([invitee.id]);

    const { error: inviteErr } = await ownerClient.rpc("invite_member", {
      p_group_id: groupId,
      p_user_id: invitee.id,
    });
    expect(inviteErr).toBeNull();

    const { error: secondErr } = await inviteeClient.rpc("decline_invitation", {
      p_group_id: groupId,
    });
    expect(secondErr).toBeNull();

    const secondDeclineRow = await declineState(expenseId);
    expect(secondDeclineRow.expense.status).toBe("deleted");
    expect(secondDeclineRow.expense.current_version_no).toBe(1);
    expect(secondDeclineRow.expense.declined_user_ids).toEqual([invitee.id]);
    expect(secondDeclineRow.expense.declined_user_ids).toHaveLength(1);
  });

  it("keeps the converted bill editable without resurrecting the decliner's user share", async () => {
    if (!isIntegrationTestReady) return;
    const [owner, invitee] = await createTestUsers(2);
    const ownerClient = authenticateAs(owner);
    const inviteeClient = authenticateAs(invitee);

    const { groupId } = await createGroup(owner, "P7 No Debt Resurrection", [invitee.id]);
    const { expenseId } = await createExpense(owner, {
      groupId,
      totalCents: 2000,
      payload: equalSplitPayload([owner.id, invitee.id], 2000),
    });

    const { error: declineErr } = await inviteeClient.rpc("decline_invitation", {
      p_group_id: groupId,
    });
    expect(declineErr).toBeNull();

    const detail = await expenseDetail(ownerClient, expenseId);
    expect(detail.expense.status).toBe("active");
    const currentPayload = detail.current.payload;

    const reAddErr = await expectRpcError(
      callRpc(
        ownerClient,
        "edit_expense",
        editArgs(expenseId, 2, 2000, equalSplitPayload([owner.id, invitee.id], 2000)),
      ),
    );
    expect(reAddErr).toBe("not_a_member");

    const { error: editErr } = await callRpc(
      ownerClient,
      "edit_expense",
      editArgs(expenseId, 2, 2000, currentPayload),
    );
    expect(editErr).toBeNull();

    const afterEdit = await declineState(expenseId);
    expect(afterEdit.expense.status).toBe("active");
    expect(afterEdit.expense.current_version_no).toBe(3);
    expect(afterEdit.expense.declined_user_ids).toEqual([]);

    const balances = await getBalances(groupId);
    expect(userNet(balances, owner.id)).toBe(1000);
    expect(balances.find((row) => row.kind === "guest")?.net_cents).toBe(-1000);
    expect(balances.some((row) => row.participant_id === invitee.id)).toBe(false);
  });
});

describe.skipIf(!isIntegrationTestReady)("P9 expense operation authorization matrix", () => {
  async function captureState(groupId: string, expenseId: string) {
    return await withPg(async (pg) => {
      const expense = (await pg.query("SELECT id, status, current_version_no, deleted_at, deleted_by FROM public.expenses WHERE id = $1", [expenseId])).rows[0];
      const versions = (await pg.query("SELECT version_no, payload FROM public.expense_versions WHERE expense_id = $1 ORDER BY version_no", [expenseId])).rows;
      const balances = (await pg.query("SELECT kind, participant_id, net_cents FROM public.group_balances WHERE group_id = $1 ORDER BY kind, participant_id", [groupId])).rows;
      const events = (await pg.query("SELECT id, kind, payload FROM public.group_events WHERE group_id = $1 ORDER BY id", [groupId])).rows;
      const members = (await pg.query("SELECT user_id, status FROM public.group_members WHERE group_id = $1 ORDER BY user_id", [groupId])).rows;
      return { expense, versions, balances, events, members };
    });
  }

  it("unknown expense returns expense_not_found on edit, delete, and restore", async () => {
    const unknownId = crypto.randomUUID();
    const [u] = await createTestUsers(1);
    const client = authenticateAs(u);

    expect(
      await expectRpcError(
        callRpc(client, "edit_expense", editArgs(unknownId, 1, 1000, equalSplitPayload([u.id], 1000))),
      ),
    ).toBe("expense_not_found");

    expect(
      await expectRpcError(
        callRpc(client, "delete_expense", { p_expense_id: unknownId }),
      ),
    ).toBe("expense_not_found");

    expect(
      await expectRpcError(
        callRpc(client, "restore_expense", { p_expense_id: unknownId }),
      ),
    ).toBe("expense_not_found");
  });

  it("enforces complete authorization matrix across all actor rows for active and deleted expense", async () => {
    const [creator, participant, acceptedNonParty, invitedMember, outsiderUser] =
      await createTestUsers(5);

    const cCreator = authenticateAs(creator);
    const cParticipant = authenticateAs(participant);
    const cNonParty = authenticateAs(acceptedNonParty);
    const cInvited = authenticateAs(invitedMember);
    const cOutsider = authenticateAs(outsiderUser);

    // Setup group with creator, participant, acceptedNonParty
    const groupId = await createGroupWithMembers(creator, [participant, acceptedNonParty]);

    // Add invited member
    await callRpc(cCreator, "invite_member", { p_group_id: groupId, p_email: invitedMember.email });

    // Active expense with creator and participant (50/50 split)
    const activeExpense = await createExpenseAck(creator, {
      groupId,
      totalCents: 2000,
      payload: equalSplitPayload([creator.id, participant.id], 2000),
    });
    const activeId = activeExpense.expenseId;

    // --- Active expense authorization tests ---
    // 1. Accepted non-party -> not_expense_party
    const stateBeforeNonPartyEdit = await captureState(groupId, activeId);
    expect(
      await expectRpcError(
        callRpc(cNonParty, "edit_expense", editArgs(activeId, 1, 2000, equalSplitPayload([creator.id, participant.id], 2000))),
      ),
    ).toBe("not_expense_party");
    expect(await captureState(groupId, activeId)).toEqual(stateBeforeNonPartyEdit);

    const stateBeforeNonPartyDelete = await captureState(groupId, activeId);
    expect(
      await expectRpcError(
        callRpc(cNonParty, "delete_expense", { p_expense_id: activeId }),
      ),
    ).toBe("not_expense_party");
    expect(await captureState(groupId, activeId)).toEqual(stateBeforeNonPartyDelete);

    // 2. Invited member -> not_a_member
    const stateBeforeInvitedEdit = await captureState(groupId, activeId);
    expect(
      await expectRpcError(
        callRpc(cInvited, "edit_expense", editArgs(activeId, 1, 2000, equalSplitPayload([creator.id, participant.id], 2000))),
      ),
    ).toBe("not_a_member");
    expect(await captureState(groupId, activeId)).toEqual(stateBeforeInvitedEdit);

    expect(
      await expectRpcError(
        callRpc(cInvited, "delete_expense", { p_expense_id: activeId }),
      ),
    ).toBe("not_a_member");

    // 3. Outsider -> not_a_member
    expect(
      await expectRpcError(
        callRpc(cOutsider, "edit_expense", editArgs(activeId, 1, 2000, equalSplitPayload([creator.id, participant.id], 2000))),
      ),
    ).toBe("not_a_member");
    expect(
      await expectRpcError(
        callRpc(cOutsider, "delete_expense", { p_expense_id: activeId }),
      ),
    ).toBe("not_a_member");

    // 4. Current non-creator participant -> allowed to edit
    const partEdit = await callRpc(
      cParticipant,
      "edit_expense",
      editArgs(activeId, 1, 2000, equalSplitPayload([creator.id, participant.id], 2000)),
    );
    expect(partEdit.error).toBeNull();
    expect(expenseAck("edit_expense", partEdit.data).versionNo).toBe(2);

    // 5. Creator -> allowed to edit (now expected version is 2)
    const creatorEdit = await callRpc(
      cCreator,
      "edit_expense",
      editArgs(activeId, 2, 2000, equalSplitPayload([creator.id, participant.id], 2000)),
    );
    expect(creatorEdit.error).toBeNull();
    expect(expenseAck("edit_expense", creatorEdit.data).versionNo).toBe(3);

    // --- Deleted expense & restore tests ---
    // Non-creator participant deletes expense
    const partDel = await callRpc(cParticipant, "delete_expense", { p_expense_id: activeId });
    expect(partDel.error).toBeNull();

    // Now activeId is deleted. Test restore authorization:
    // Non-party -> not_expense_party
    const stateBeforeNonPartyRestore = await captureState(groupId, activeId);
    expect(
      await expectRpcError(
        callRpc(cNonParty, "restore_expense", { p_expense_id: activeId }),
      ),
    ).toBe("not_expense_party");
    expect(await captureState(groupId, activeId)).toEqual(stateBeforeNonPartyRestore);

    // Invited -> not_a_member
    expect(
      await expectRpcError(
        callRpc(cInvited, "restore_expense", { p_expense_id: activeId }),
      ),
    ).toBe("not_a_member");

    // Outsider -> not_a_member
    expect(
      await expectRpcError(
        callRpc(cOutsider, "restore_expense", { p_expense_id: activeId }),
      ),
    ).toBe("not_a_member");

    // Non-creator participant -> allowed to restore!
    const partRestore = await callRpc(cParticipant, "restore_expense", { p_expense_id: activeId });
    expect(partRestore.error).toBeNull();

    // Creator deletes again
    const creatorDel = await callRpc(cCreator, "delete_expense", { p_expense_id: activeId });
    expect(creatorDel.error).toBeNull();

    // Creator restores
    const creatorRestore = await callRpc(cCreator, "restore_expense", { p_expense_id: activeId });
    expect(creatorRestore.error).toBeNull();
  });

  it("enforces not_a_member on departed creator and departed participant", async () => {
    const [creator, participant] = await createTestUsers(2);
    const cCreator = authenticateAs(creator);
    const cParticipant = authenticateAs(participant);

    const groupId = await createGroupWithMembers(creator, [participant]);
    const exp = await createExpenseAck(creator, {
      groupId,
      totalCents: 2000,
      payload: equalSplitPayload([creator.id, participant.id], 2000),
    });

    // Simulate departed participant by removing their membership row
    await withPg(async (pg) => {
      await pg.query("DELETE FROM public.group_members WHERE group_id = $1 AND user_id = $2", [
        groupId,
        participant.id,
      ]);
    });

    // Departed participant denied on edit, delete, restore
    expect(
      await expectRpcError(
        callRpc(cParticipant, "edit_expense", editArgs(exp.expenseId, 1, 2000, equalSplitPayload([creator.id], 2000))),
      ),
    ).toBe("not_a_member");

    expect(
      await expectRpcError(
        callRpc(cParticipant, "delete_expense", { p_expense_id: exp.expenseId }),
      ),
    ).toBe("not_a_member");

    expect(
      await expectRpcError(
        callRpc(cParticipant, "restore_expense", { p_expense_id: exp.expenseId }),
      ),
    ).toBe("not_a_member");

    // Simulate departed creator by removing creator membership row
    await withPg(async (pg) => {
      await pg.query("DELETE FROM public.group_members WHERE group_id = $1 AND user_id = $2", [
        groupId,
        creator.id,
      ]);
    });

    // Departed creator denied on edit, delete, restore
    expect(
      await expectRpcError(
        callRpc(cCreator, "edit_expense", editArgs(exp.expenseId, 1, 2000, equalSplitPayload([creator.id], 2000))),
      ),
    ).toBe("not_a_member");

    expect(
      await expectRpcError(
        callRpc(cCreator, "delete_expense", { p_expense_id: exp.expenseId }),
      ),
    ).toBe("not_a_member");

    expect(
      await expectRpcError(
        callRpc(cCreator, "restore_expense", { p_expense_id: exp.expenseId }),
      ),
    ).toBe("not_a_member");
  });

  it("claimed guest authorization: party rights on active and restore, revoked when removed", async () => {
    const [creator, claimant] = await createTestUsers(2);
    const cCreator = authenticateAs(creator);
    const cClaimant = authenticateAs(claimant);
    const groupId = await createGroupWithMembers(creator, [claimant]);

    // Create expense with guest
    const exp = await createExpenseAck(creator, {
      groupId,
      totalCents: 2000,
      payload: {
        items: [],
        participants: [
          { kind: "user", userId: creator.id },
          { kind: "guest", guestId: null, displayName: "Guest Claim Matrix" },
        ],
        shares: [1000, 1000],
        payers: [{ participantIndex: 0, amountCents: 2000 }],
        itemAssignments: null,
      },
    });

    const detailRes = await callRpc(cCreator, "get_expense", { p_expense_id: exp.expenseId });
    const detail = decodeRpcData("get_expense", detailRes.data, decodeExpenseDetail);
    const guestRef = detail.current.payload.participants[1];
    if (guestRef.kind !== "guest") {
      throw new Error("expected the second payload participant to be a guest");
    }
    const guestId = guestRef.guestId;

    // Before claim: claimant has accepted membership in group, but is not an expense party
    expect(
      await expectRpcError(
        callRpc(cClaimant, "edit_expense", editArgs(exp.expenseId, 1, 2000, detail.current.payload)),
      ),
    ).toBe("not_expense_party");

    expect(
      await expectRpcError(
        callRpc(cClaimant, "delete_expense", { p_expense_id: exp.expenseId }),
      ),
    ).toBe("not_expense_party");

    // Claimant claims guest
    const tokenRes = await callRpc(cCreator, "create_guest_claim_token", { p_guest_id: guestId });
    const token = guestClaimToken("create_guest_claim_token", tokenRes.data);
    await callRpc(cClaimant, "claim_guest", { p_token: token });

    // Now claimant is recognized on the effective current version (v1)!
    // Can edit
    const editRes = await callRpc(cClaimant, "edit_expense", {
      p_expense_id: exp.expenseId,
      p_expected_version_no: 1,
      p_occurred_on: "2026-09-01",
      p_title: "Edited By Claimed Guest",
      p_merchant_name: null,
      p_expense_type: "single_amount",
      p_total_cents: 2000,
      p_service_fee_bps: 0,
      p_fixed_fee_cents: 0,
      p_payload: {
        items: [],
        participants: [
          { kind: "user", userId: creator.id },
          { kind: "user", userId: claimant.id },
        ],
        shares: [1000, 1000],
        payers: [{ participantIndex: 0, amountCents: 2000 }],
        itemAssignments: null,
      },
    });
    expect(editRes.error).toBeNull();
    expect(expenseAck("edit_expense", editRes.data).versionNo).toBe(2);

    // Can delete
    const delRes = await callRpc(cClaimant, "delete_expense", { p_expense_id: exp.expenseId });
    expect(delRes.error).toBeNull();

    // Can restore (identity from effective current version v2)
    const restoreRes = await callRpc(cClaimant, "restore_expense", { p_expense_id: exp.expenseId });
    expect(restoreRes.error).toBeNull();
  });
});
