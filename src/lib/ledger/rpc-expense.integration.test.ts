import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { forceLockContentionRace } from "@/test/db-race-barrier";
import type { E2eeActor } from "@/test/e2ee-actor";
import { prepareActorClaim } from "@/test/e2ee-actor-claim";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { createKeyedGroup, lunchExpense } from "@/test/e2ee-actor-fixtures";
import { decodeExpenseAppendAck } from "@/lib/sync/ledger-append-args";
import { ledgerProfiles } from "@/lib/sync/ledger-projection";
import { decodeLedgerExpenseContext } from "@/lib/sync/ledger-wire";
import type { AppendExpenseDeletionInput, AppendExpenseEditInput, AppendNewExpenseInput } from "@/lib/sync/ledger-write";
import {
  createTestUsers,
  createGroup,
  createE2eeActor,
  acceptInvitation,
  createExpense,
  equalSplitPayload,
  getBalances,
  expectRpcError,
  authenticateAs,
  withPg,
  rpcDecoded,
  resetRateLimit,
  decodeRpcData,
  inviteArgs,
  type TestUser,
} from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { assertLedgerInvariantsAfterEach } from "@/test/ledger-invariants";
import { decodeMutationAck } from "@/lib/ledger/decode";
import { decodeGroupLedgerMetadata } from "@/lib/ledger/decode-group-overview";
import { decodeExpenseDetail } from "@/lib/ledger/decode-expense";
import { decodeContentV1, decodeMoneyV1, encodeContentV1 } from "@/lib/ledger/facts/codec";
import { expenseDetailOf, expenseHealthOf, expenseSummariesOf } from "@/lib/ledger/facts/projection";
import type { MoneyV1 } from "@/lib/ledger/facts/types";
import type { Database } from "@/types/database";
import type { ExpenseItemPayload, MutationAck } from "@/types/ledger";

assertLedgerInvariantsAfterEach();

type RpcResult = { data: unknown; error: { message: string } | null };

const OCCURRED_ON = "2026-09-01";

let alice: TestUser;
let bruno: TestUser;
let carla: TestUser;
let outsider: TestUser;
let aliceClient: SupabaseClient;
let aliceActor: E2eeActor;
let brunoActor: E2eeActor;
let carlaActor: E2eeActor;
let outsiderActor: E2eeActor;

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

function editOf(input: AppendNewExpenseInput, expectedVersionNo: number): AppendExpenseEditInput {
  const { groupId, expenseId, header, payload } = input;
  return { groupId, expenseId, expectedVersionNo, header, payload };
}

async function encryptedDetail(actor: E2eeActor, { expenseId }: AppendExpenseDeletionInput) {
  const locator = await rpcDecoded(
    actor.client, "get_ledger_expense_context", { p_expense_id: expenseId }, decodeLedgerExpenseContext,
  );
  const [meta, state, history] = await Promise.all([
    rpcDecoded(actor.client, "get_group_ledger_metadata", { p_group_id: locator.groupId }, decodeGroupLedgerMetadata),
    actor.sync(locator.groupId),
    actor.history(expenseId),
  ]);
  const folded = new Set(state.expenses.get(expenseId)?.versions.flatMap(({ valid, seq, versionNo }) =>
    valid ? [`${seq}:${versionNo}`] : []));
  const versions = new Map(history.versions.flatMap(({ seq, versionNo, authorId, createdAt, money }) =>
    money !== null && folded.has(`${seq}:${versionNo}`)
      ? [[versionNo, { expenseId, versionNo, authorId, createdAt, money }] as const]
      : []));
  const detail = expenseDetailOf({
    state, contents: new Map([[expenseId, history.contents]]), expenseId,
    meta: {
      group: { id: meta.group.id, name: meta.group.name, kind: meta.group.kind },
      profiles: ledgerProfiles(meta),
      guestClaimLinkGenerations: new Map(locator.claimLinks.map(({ guestId, generation }) => [guestId, generation])),
      versions: new Map([[expenseId, versions]]),
    },
  });
  if (detail === null) throw new Error("Verified expense detail missing");
  return detail;
}

function expenseLine(description: string, cents: number): ExpenseItemPayload {
  return { description, quantityMilliunits: 1000, unitPriceCents: cents, totalPriceCents: cents };
}

function itemizedBill(input: {
  groupId: string; userIds: string[]; totalCents: number; items: ExpenseItemPayload[];
  serviceFeeBasisPoints?: number; fixedFeeCents?: number;
}): AppendNewExpenseInput {
  const { groupId, userIds, totalCents, items, serviceFeeBasisPoints = 0, fixedFeeCents = 0 } = input;
  const bill = newExpense(groupId, userIds, totalCents);
  return {
    ...bill,
    header: { ...bill.header, expenseType: "itemized", serviceFeeBasisPoints, fixedFeeCents },
    payload: { ...bill.payload, items },
  };
}

async function openedMoney(actor: E2eeActor, expenseId: string) {
  const history = await actor.history(expenseId);
  const version = history.versions.at(-1);
  if (!version?.signatureValid || version.money === null) throw new Error("Verified money missing");
  return version.money;
}

function guestBill(groupId: string, totalCents: number, displayName = "Zé", guestId: string | null = null) {
  const input = newExpense(groupId, [alice.id], totalCents);
  input.payload.participants.push({ kind: "guest", guestId, displayName });
  const share = Math.floor(totalCents / 2);
  input.payload.shares = [totalCents - share, share];
  return input;
}

function guestFromMoney(money: MoneyV1) {
  const guest = money.participants.find((participant) => participant.kind === "guest");
  if (guest === undefined) throw new Error("Verified guest missing");
  return guest;
}

async function expectPayloadRefused(input: AppendNewExpenseInput, path: readonly (string | number)[]) {
  const { lastSeq } = await brunoActor.sync(input.groupId);
  await expect(aliceActor.createExpense(input)).rejects.toMatchObject({
    code: "invalid_payload", cause: { code: "invalid_fact", path },
  });
  const state = await brunoActor.sync(input.groupId);
  expect(state.lastSeq).toBe(lastSeq);
  expect(state.expenses.has(input.expenseId)).toBe(false);
}

async function expenseHealth(actor: E2eeActor, { groupId, expenseId }: AppendExpenseDeletionInput) {
  const [state, history] = await Promise.all([actor.sync(groupId), actor.history(expenseId)]);
  return expenseHealthOf({
    state, expenseId, contents: new Map([[expenseId, history.contents]]), chainValid: history.chainValid,
  });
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
    [aliceActor, brunoActor, carlaActor, outsiderActor] = await Promise.all(
      [alice, bruno, carla, outsider].map(createE2eeActor),
    );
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
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno, carla] });
    const input = newExpense(groupId, [bruno.id, carla.id], 2000);
    const { lastSeq } = await aliceActor.sync(groupId);
    await expect(aliceActor.createExpense(input)).rejects.toMatchObject({ code: "creator_not_participant" });
    await expect((await aliceActor.prepareExpense(input)).send()).rejects.toMatchObject({ code: "creator_not_participant" });
    expect((await aliceActor.sync(groupId)).lastSeq).toBe(lastSeq);
    await expectNets([aliceActor, brunoActor, carlaActor], groupId, []);
  });

  it("edit total recomputes balances and records [old, new] in changeSummary.totalCents", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    const input = newExpense(groupId, [alice.id, bruno.id], 2000);
    await aliceActor.createExpense(input);
    const edit = { ...newExpense(groupId, [alice.id, bruno.id], 5000), expenseId: input.expenseId };
    await aliceActor.editExpense(editOf(edit, 1));

    const detail = await encryptedDetail(brunoActor, input);
    expect(detail.current.changeSummary?.totalCents).toEqual([2000, 5000]);
    expect(detail.versions.map(({ versionNo }) => versionNo)).toEqual([2, 1]);
    await expectNets([aliceActor, brunoActor], groupId, [[alice.id, 2500], [bruno.id, -2500]]);
  });

  it("edit swapping only the payer reports payersChanged without a total change", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    const input = newExpense(groupId, [alice.id, bruno.id], 2000);
    await aliceActor.createExpense(input);
    await aliceActor.editExpense({ ...editOf(input, 1), payload: equalSplitPayload([alice.id, bruno.id], 2000, 1) });

    const detail = await encryptedDetail(brunoActor, input);
    expect(detail.current.changeSummary?.payersChanged).toBe(true);
    expect(detail.current.changeSummary?.totalCents).toBeNull();
    await expectNets([aliceActor, brunoActor], groupId, [[alice.id, -1000], [bruno.id, 1000]]);
  });

  it("edit adding a participant reports them in participantsAdded and balances", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno, carla] });
    const input = newExpense(groupId, [alice.id, bruno.id], 2000);
    await aliceActor.createExpense(input);
    await aliceActor.editExpense({ ...editOf(input, 1), payload: equalSplitPayload([alice.id, bruno.id, carla.id], 2000) });

    expect((await encryptedDetail(carlaActor, input)).current.changeSummary?.participantsAdded).toEqual([carla.id]);
    await expectNets([aliceActor, brunoActor, carlaActor], groupId, [[alice.id, 1333], [bruno.id, -667], [carla.id, -666]]);
  });

  it("edit removing a participant reports participantsRemoved and drops their balance", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno, carla] });
    const input = newExpense(groupId, [alice.id, bruno.id, carla.id], 3000);
    await aliceActor.createExpense(input);
    await aliceActor.editExpense({ ...editOf(input, 1), payload: equalSplitPayload([alice.id, bruno.id], 3000) });

    expect((await encryptedDetail(carlaActor, input)).current.changeSummary?.participantsRemoved).toEqual([carla.id]);
    await expectNets([aliceActor, brunoActor, carlaActor], groupId, [[alice.id, 1500], [bruno.id, -1500]]);
  });

  it("edit ONLY the date preserves version 1 old date and records new date on version 2", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    const input = newExpense(groupId, [alice.id, bruno.id], 2000);
    const oldDate = "2026-08-01";
    const newDate = "2026-08-15";
    const oldHeader = { ...input.header, occurredOn: oldDate };
    await aliceActor.createExpense({ ...input, header: oldHeader });
    await aliceActor.editExpense({ ...editOf(input, 1), header: { ...oldHeader, occurredOn: newDate } });

    const detail = await encryptedDetail(brunoActor, input);
    expect(detail.expense.occurredOn).toBe(newDate);
    expect(detail.current).toMatchObject({ versionNo: 2, occurredOn: newDate });
    expect(detail.versions.map(({ versionNo, occurredOn }) => [versionNo, occurredOn])).toEqual([[2, newDate], [1, oldDate]]);
    const state = await brunoActor.sync(groupId);
    const history = await brunoActor.history(input.expenseId);
    const contents = new Map([[input.expenseId, history.contents]]);
    expect(expenseSummariesOf({ state, contents, viewerId: bruno.id })).toEqual([
      expect.objectContaining({ id: input.expenseId, versionNo: 2, occurredOn: newDate }),
    ]);
    await expectNets([aliceActor, brunoActor], groupId, [[alice.id, 1000], [bruno.id, -1000]]);
  });

  it("binds guest ownership to its first expense through claim and edit", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    const guestId = crypto.randomUUID();
    const displayName = "Convidado FK Test";
    const input = newExpense(groupId, [alice.id], 2000);
    input.payload.participants.push({ kind: "guest", guestId, displayName });
    input.payload.shares = [1000, 1000];
    const created = await aliceActor.createExpense(input);
    const credential = await (await prepareActorClaim(aliceActor, {
      groupId, guestId, epoch: 1, versionNo: created.versionNo,
      preview: { v: 1, displayName, expenseTitle: input.header.title, shareCents: 1000 },
    })).send();
    await brunoActor.claimGuest(credential);
    await expectNets([aliceActor, brunoActor], groupId, [[alice.id, 1000], [bruno.id, -1000]]);

    const edit = newExpense(groupId, [alice.id, bruno.id], 3000);
    await aliceActor.editExpense(editOf({ ...edit, expenseId: input.expenseId }, 1));
    const history = await brunoActor.history(input.expenseId);
    expect(history.chainValid).toBe(true);
    expect(history.versions.map(({ versionNo }) => versionNo)).toEqual([1, 2]);
    expect(history.versions[0]?.money?.participants).toContainEqual({ kind: "guest", guestId, displayName });
    expect((await brunoActor.sync(groupId)).guestClaims.get(guestId)).toBe(bruno.id);

    const copied = { ...input, expenseId: crypto.randomUUID(), clientId: crypto.randomUUID() };
    await expect((await aliceActor.prepareExpense(copied)).send()).rejects.toMatchObject({ code: "invalid_argument" });
    expect((await brunoActor.sync(groupId)).expenses.has(copied.expenseId)).toBe(false);
    await expectNets([aliceActor, brunoActor], groupId, [[alice.id, 1500], [bruno.id, -1500]]);
  });

  it("edit rejects a stale p_expected_version_no", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    const input = newExpense(groupId, [alice.id, bruno.id], 2000);
    const created = await aliceActor.createExpense(input);
    await expect(aliceActor.editExpense(editOf(input, 9))).rejects.toMatchObject({ code: "stale_version" });
    const proposal = await aliceActor.prepareEdit(editOf(input, 1));
    expect(await expectRpcError(aliceActor.client.rpc("append_expense_version", {
      ...proposal.args, p_expected_version_no: 9,
    }))).toBe("stale_version");
    expect((await brunoActor.sync(groupId)).lastSeq).toBe(created.ledgerVersion);
    await expectNets([aliceActor, brunoActor], groupId, [[alice.id, 1000], [bruno.id, -1000]]);
  });

  it("editing a deleted expense with new money cannot restore it", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    const input = newExpense(groupId, [alice.id, bruno.id], 2000);
    await aliceActor.createExpense(input);
    await aliceActor.deleteExpense(input);
    const changed = { ...newExpense(groupId, [alice.id, bruno.id], 3000), expenseId: input.expenseId };
    await expect(aliceActor.editExpense(editOf(changed, 2)))
      .rejects.toMatchObject({ code: "invalid_payload", cause: "lifecycle_money_mismatch" });
    const record = await (await aliceActor.prepareEdit(editOf(changed, 2))).send();
    for (const actor of [aliceActor, brunoActor]) {
      const entry = (await actor.sync(groupId)).expenses.get(input.expenseId);
      expect(entry?.current).toMatchObject({ versionNo: 2, lifecycle: "deleted" });
      expect(entry?.versions.at(-1)).toMatchObject({ seq: record.ledgerVersion, reason: "lifecycle_money_mismatch" });
    }
    expect(await expenseEvents(input)).toEqual(["expense_created", "expense_deleted", "expense_restored"]);
    await expectNets([aliceActor, brunoActor], groupId, []);
  });

  it("delete empties balances and marks the expense deleted by the actor; restore reverses both", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    const input = newExpense(groupId, [alice.id, bruno.id], 2000);
    await aliceActor.createExpense(input);
    const before = await encryptedDetail(brunoActor, input);
    await expectNets([aliceActor, brunoActor], groupId, [[alice.id, 1000], [bruno.id, -1000]]);

    await aliceActor.deleteExpense(input);
    await expectNets([aliceActor, brunoActor], groupId, []);
    const deleted = await encryptedDetail(brunoActor, input);
    expect(deleted.expense).toMatchObject({
      status: "deleted", currentVersionNo: 2, deletedBy: alice.id, deletedAt: expect.any(String),
    });
    expect(deleted.participants).toEqual(before.participants);

    await brunoActor.restoreExpense(input);
    await expectNets([aliceActor, brunoActor], groupId, [[alice.id, 1000], [bruno.id, -1000]]);
    const restored = await encryptedDetail(aliceActor, input);
    expect(restored.expense).toMatchObject({ status: "active", currentVersionNo: 3, deletedBy: null, deletedAt: null });
    expect(restored.participants).toEqual(before.participants);
  });

  it("a second delete and a second restore are refused, and a forced second delete folds invalid", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    const input = newExpense(groupId, [alice.id, bruno.id], 2000);
    await aliceActor.createExpense(input);
    const deletion = await aliceActor.prepareDeletion(input);
    const deleted = await deletion.send();
    expect(await deletion.send()).toEqual({ ...deleted, eventId: null });
    await expect(aliceActor.deleteExpense(input)).rejects.toMatchObject({ code: "expense_deleted" });
    const forced = await (await aliceActor.prepareDeletion(input)).send();
    for (const actor of [aliceActor, brunoActor]) {
      const entry = (await actor.sync(groupId)).expenses.get(input.expenseId);
      expect(entry?.current).toMatchObject({ versionNo: 2, lifecycle: "deleted" });
      expect(entry?.versions.at(-1)).toMatchObject({ seq: forced.ledgerVersion, reason: "expense_deleted" });
    }

    const restoration = await aliceActor.prepareRestore(input);
    const restored = await restoration.send();
    expect(await restoration.send()).toEqual({ ...restored, eventId: null });
    await expect(aliceActor.restoreExpense(input)).rejects.toMatchObject({ code: "expense_not_deleted" });
    await expect(aliceActor.prepareRestore(input)).rejects.toMatchObject({ code: "expense_not_deleted" });
    expect(await expenseEvents(input)).toEqual(["expense_created", "expense_deleted", "expense_deleted", "expense_restored"]);
    expect((await brunoActor.history(input.expenseId)).versions.map(({ versionNo }) => versionNo)).toEqual([1, 2, 3, 4]);
    await expectNets([aliceActor, brunoActor], groupId, [[alice.id, 1000], [bruno.id, -1000]]);
  });

  it("a non-member cannot create, edit, delete or read a group expense", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    const input = newExpense(groupId, [alice.id, bruno.id], 2000);
    const created = await aliceActor.createExpense(input);
    const proposals = await Promise.all([
      aliceActor.prepareExpense(newExpense(groupId, [alice.id, bruno.id], 2000)),
      aliceActor.prepareEdit(editOf(input, 1)),
      aliceActor.prepareDeletion(input),
    ]);
    for (const { args } of proposals) {
      expect(await expectRpcError(outsiderActor.client.rpc("append_expense_version", args))).toBe("not_a_member");
    }
    await expect(outsiderActor.history(input.expenseId)).rejects.toMatchObject({ code: "not_a_member" });
    const { NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_ANON_KEY: key } = process.env;
    if (!url || !key) throw new Error("Missing anonymous client configuration");
    const anonymous = createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    for (const { args } of proposals) {
      const { data, error } = await anonymous.rpc("append_expense_version", args);
      expect(data).toBeNull();
      expect(error).not.toBeNull();
    }
    const deniedHistory = await anonymous.rpc("get_expense_history", { p_expense_id: input.expenseId });
    expect(deniedHistory.data).toBeNull();
    expect(deniedHistory.error).not.toBeNull();
    expect((await brunoActor.sync(groupId)).lastSeq).toBe(created.ledgerVersion);
    await expectNets([aliceActor, brunoActor], groupId, [[alice.id, 1000], [bruno.id, -1000]]);
  });

  it("a member who is neither author nor participant is refused with not_expense_party on edit, delete and restore", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno, carla] });
    const input = newExpense(groupId, [alice.id, bruno.id], 2000);
    const created = await aliceActor.createExpense(input);
    await expect((await carlaActor.prepareEdit(editOf(input, 1))).send()).rejects.toMatchObject({ code: "not_expense_party" });
    await expect((await carlaActor.prepareDeletion(input)).send()).rejects.toMatchObject({ code: "not_expense_party" });
    expect((await carlaActor.sync(groupId)).lastSeq).toBe(created.ledgerVersion);

    const deleted = await aliceActor.deleteExpense(input);
    await expect((await carlaActor.prepareRestore(input)).send()).rejects.toMatchObject({ code: "not_expense_party" });
    expect((await carlaActor.sync(groupId)).lastSeq).toBe(deleted.ledgerVersion);
    await expectNets([aliceActor, brunoActor, carlaActor], groupId, []);
    await aliceActor.restoreExpense(input);
    await expectNets([aliceActor, brunoActor, carlaActor], groupId, [[alice.id, 1000], [bruno.id, -1000]]);
  });

  it("a historical participant who is not the creator may restore a deleted expense; an unrelated member may not", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno, carla] });
    const input = newExpense(groupId, [alice.id, bruno.id], 2000);
    await aliceActor.createExpense(input);
    const edit = { ...newExpense(groupId, [alice.id, bruno.id], 3000), expenseId: input.expenseId };
    await brunoActor.editExpense(editOf(edit, 1));
    await brunoActor.deleteExpense(input);
    await brunoActor.restoreExpense(input);
    const restored = await encryptedDetail(aliceActor, input);
    expect(restored.expense).toMatchObject({ status: "active", currentVersionNo: 4 });
    expect(restored.versions.map(({ versionNo }) => versionNo)).toEqual([4, 3, 2, 1]);
    await expectNets([aliceActor, brunoActor, carlaActor], groupId, [[alice.id, 1500], [bruno.id, -1500]]);

    await brunoActor.deleteExpense(input);
    await expect(carlaActor.restoreExpense(input)).rejects.toMatchObject({ code: "not_expense_party" });
    await aliceActor.restoreExpense(input);
    expect((await encryptedDetail(carlaActor, input)).expense.status).toBe("active");
    await expectNets([aliceActor, brunoActor, carlaActor], groupId, [[alice.id, 1500], [bruno.id, -1500]]);
  });

  it("refuses shares that do not sum to the total before append", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    const input = newExpense(groupId, [alice.id, bruno.id], 2000);
    input.payload.shares = [1000, 1001];
    await expectPayloadRefused(input, ["shares"]);
  });

  it("refuses payers that do not sum to the total before append", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    const input = newExpense(groupId, [alice.id, bruno.id], 2000);
    input.payload.payers = [{ participantIndex: 0, amountCents: 1999 }];
    await expectPayloadRefused(input, ["payers"]);
  });

  it("marks an itemized total that disagrees with items and fees as display-only inconsistency", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    const input = itemizedBill({
      groupId, userIds: [alice.id, bruno.id], totalCents: 11001, serviceFeeBasisPoints: 1000,
      items: [expenseLine("Pão de queijo", 10000)],
    });
    input.payload.shares = [5500, 5501];
    input.payload.itemAssignments = [{ itemIndex: 0, participantIndex: 0, amountCents: 10000 }];
    await (await aliceActor.prepareExpense(input)).send();

    for (const actor of [aliceActor, brunoActor]) {
      expect(await expenseHealth(actor, input)).toMatchObject({ contentInconsistent: true, invalidLatest: false, chainValid: true });
    }
    await expectNets([aliceActor, brunoActor], groupId, [[alice.id, 5501], [bruno.id, -5501]]);
  });

  it("refuses a payer pointing at a guest before append", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    const input = newExpense(groupId, [alice.id, bruno.id], 3000);
    input.payload.participants.push({ kind: "guest", guestId: null, displayName: "Zé" });
    input.payload.shares = [1000, 1000, 1000];
    input.payload.payers = [{ participantIndex: 2, amountCents: 3000 }];
    await expectPayloadRefused(input, ["payers", 0, "participantIndex"]);
  });

  it("refuses a repeated participant before append", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    const input = newExpense(groupId, [alice.id, bruno.id, bruno.id], 2000);
    input.payload.shares = [1000, 500, 500];
    await expectPayloadRefused(input, ["participants", 2, "userId"]);
  });

  it("accepts an itemized expense whose assignments reconcile per item and persists them", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    const input = itemizedBill({
      groupId, userIds: [alice.id, bruno.id], totalCents: 5500, serviceFeeBasisPoints: 1000,
      items: [
        expenseLine("Pão de queijo", 3000),
        { description: "Café", quantityMilliunits: 2000, unitPriceCents: 1000, totalPriceCents: 2000 },
      ],
    });
    input.payload.shares = [3300, 2200];
    input.payload.itemAssignments = [
      { itemIndex: 0, participantIndex: 0, amountCents: 3000 },
      { itemIndex: 1, participantIndex: 1, amountCents: 2000 },
    ];
    expect((await aliceActor.createExpense(input)).versionNo).toBe(1);

    const detail = await encryptedDetail(brunoActor, input);
    expect(detail.current.payload.itemAssignments).toEqual(input.payload.itemAssignments);
    expect(await expenseHealth(brunoActor, input)).toMatchObject({ contentInconsistent: false });
    await expectNets([aliceActor, brunoActor], groupId, [[alice.id, 2200], [bruno.id, -2200]]);
  });

  it("refuses more than 50 participants before append", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    const userIds = [alice.id, ...Array.from({ length: 50 }, () => crypto.randomUUID())];
    await expectPayloadRefused(newExpense(groupId, userIds, 1000), ["participants"]);
  });

  it("rejects money JSON missing the shares key", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    const input = newExpense(groupId, [alice.id, bruno.id], 1000);
    await aliceActor.createExpense(input);
    const money = await openedMoney(brunoActor, input.expenseId);
    const missing = { ...money, shares: undefined };
    expect(decodeMoneyV1(JSON.stringify(missing))).toEqual({ ok: false, issue: { code: "invalid_fact", path: ["shares"] } });
  });

  it("an item description over 240 code points fails before append", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    const input = itemizedBill({
      groupId, userIds: [alice.id], totalCents: 1000, items: [expenseLine("R".repeat(241), 1000)],
    });
    await expectPayloadRefused(input, ["items", 0, "description"]);
  });

  it.each(["R", "😀"])("counts 240 occurrences of %s on create and edit, not UTF-16 units", async (character) => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    const description = character.repeat(240);
    const input = itemizedBill({ groupId, userIds: [alice.id], totalCents: 1000, items: [expenseLine(description, 1000)] });
    const one = await aliceActor.createExpense(input);
    const rejected = { ...input.payload, items: [expenseLine(description + character, 1000)] };
    await expect(aliceActor.editExpense({ ...editOf(input, 1), payload: rejected }))
      .rejects.toMatchObject({ code: "invalid_payload", cause: { path: ["items", 0, "description"] } });
    expect((await brunoActor.sync(groupId)).lastSeq).toBe(one.ledgerVersion);
    expect((await aliceActor.editExpense(editOf(input, 1))).versionNo).toBe(2);

    const history = await brunoActor.history(input.expenseId);
    expect([...history.contents.values()].map(({ items }) => items[0]?.description)).toEqual([description, description]);
    await expectNets([aliceActor, brunoActor], groupId, []);
  });

  it("rejects a JSON quantity with a fractional representation", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    const input = itemizedBill({ groupId, userIds: [alice.id], totalCents: 100, items: [expenseLine("Item", 100)] });
    await aliceActor.createExpense(input);
    const content = (await brunoActor.history(input.expenseId)).contents.get(1);
    if (!content) throw new Error("Verified content missing");
    const canonical = encodeContentV1(content);
    expect(decodeContentV1(canonical).ok).toBe(true);
    expect(decodeContentV1(canonical.replace('"quantityMilliunits":1000', '"quantityMilliunits":1000.0')).ok).toBe(false);
  });

  it("refuses more than 5000 itemAssignments before append", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    const input = itemizedBill({
      groupId, userIds: [alice.id, bruno.id], totalCents: 1, items: [expenseLine("Item único", 1)],
    });
    input.payload.itemAssignments = Array.from({ length: 5001 }, () => ({ itemIndex: 0, participantIndex: 0, amountCents: 0 }));
    await expectPayloadRefused(input, ["itemAssignments"]);
  });

  it("refuses duplicate (itemIndex, participantIndex) assignments before append", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    const input = itemizedBill({
      groupId, userIds: [alice.id, bruno.id], totalCents: 2000, items: [expenseLine("Jantar", 2000)],
    });
    input.payload.shares = [2000, 0];
    input.payload.itemAssignments = [
      { itemIndex: 0, participantIndex: 0, amountCents: 1200 },
      { itemIndex: 0, participantIndex: 0, amountCents: 800 },
    ];
    await expectPayloadRefused(input, ["itemAssignments", 1, "itemIndex"]);
  });

  it("marks an item with no assignment as display-only inconsistency", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    const input = itemizedBill({
      groupId, userIds: [alice.id, bruno.id], totalCents: 3000,
      items: [expenseLine("Pão", 1000), { ...expenseLine("Café", 1000), quantityMilliunits: 2000, totalPriceCents: 2000 }],
    });
    input.payload.shares = [3000, 0];
    input.payload.itemAssignments = [{ itemIndex: 0, participantIndex: 0, amountCents: 1000 }];
    await (await aliceActor.prepareExpense(input)).send();

    for (const actor of [aliceActor, brunoActor]) {
      expect(await expenseHealth(actor, input)).toMatchObject({ contentInconsistent: true, invalidLatest: false, chainValid: true });
    }
    await expectNets([aliceActor, brunoActor], groupId, []);
  });

  it("an unclaimed guest is materialized with a filled guestId and shows up as a guest balance", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    const input = guestBill(groupId, 3000);
    await aliceActor.createExpense(input);

    const detail = await encryptedDetail(brunoActor, input);
    const { guestId } = guestFromMoney(await openedMoney(brunoActor, input.expenseId));
    expect(guestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(detail.current.payload.participants[1]).toEqual({ kind: "guest", guestId, displayName: "Zé" });
    expect(detail.participants[1]).toMatchObject({
      kind: "guest", guest: { displayName: "Zé", claimedBy: null, claimLinkGeneration: 0 },
    });
    const { balances } = await expectActorsAgree([aliceActor, brunoActor], groupId);
    expect(balances).toHaveLength(2);
    expect(balances).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "guest", participantId: guestId, netCents: -1500 }),
      expect.objectContaining({ kind: "user", participantId: alice.id, netCents: 1500 }),
    ]));
  });

  describe("item icons", () => {
    function withIcon(groupId: string, icon: string) {
      const input = itemizedBill({
        groupId, userIds: [alice.id], totalCents: 6000,
        items: [
          { description: "Chopp", quantityMilliunits: 2000, unitPriceCents: 1200, totalPriceCents: 2400, icon },
          expenseLine("Porção da casa", 3600),
        ],
      });
      input.payload.itemAssignments = [
        { itemIndex: 0, participantIndex: 0, amountCents: 2400 },
        { itemIndex: 1, participantIndex: 0, amountCents: 3600 },
      ];
      return input;
    }

    it("stores the icon of a classified item and none for an unclassified one", async () => {
      const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
      const input = withIcon(groupId, "beer");
      await aliceActor.createExpense(input);
      const history = await brunoActor.history(input.expenseId);
      expect(history.contents.get(1)?.items.map(({ icon }) => icon)).toEqual(["beer", null]);
      const detail = await encryptedDetail(brunoActor, input);
      expect(detail.current.payload.items.map(({ icon }) => icon)).toEqual(["beer", undefined]);
      expect(Object.keys(detail.current.payload.items[1])).not.toContain("icon");
      await expectNets([aliceActor, brunoActor], groupId, []);
    });

    it("stores an icon key this build does not know and keeps it through an edit", async () => {
      const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
      const input = withIcon(groupId, "caviar");
      await aliceActor.createExpense(input);
      await aliceActor.editExpense(editOf(input, 1));
      const detail = await encryptedDetail(brunoActor, input);
      expect(detail.versions.map(({ payload }) => payload.items.map(({ icon }) => icon)))
        .toEqual([["caviar", undefined], ["caviar", undefined]]);
      expect(Object.keys(detail.current.payload.items[0])).toContain("icon");
      await expectNets([aliceActor, brunoActor], groupId, []);
    });

    it("rejects malformed icon keys but accepts canonical null for an unclassified item", async () => {
      const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
      for (const icon of ["Pizza", "", "pizza grande", "../beer", "a".repeat(33)]) {
        await expectPayloadRefused(withIcon(groupId, icon), ["items", 0, "icon"]);
      }
      const input = withIcon(groupId, "beer");
      await aliceActor.createExpense(input);
      const content = (await brunoActor.history(input.expenseId)).contents.get(1);
      const first = content?.items[0];
      if (!content || !first) throw new Error("Verified icon content missing");
      const itemsWith = (icon: unknown) => JSON.stringify({
        ...content, items: [{ ...first, icon }, ...content.items.slice(1)],
      });
      expect(decodeContentV1(itemsWith(null)).ok).toBe(true);
      expect(decodeContentV1(itemsWith(3))).toMatchObject({ ok: false, issue: { path: ["items", 0, "icon"] } });
      await expectNets([aliceActor, brunoActor], groupId, []);
    });
  });

  it("rejects omitted, null and blank guest names before create", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    await expectPayloadRefused(guestBill(groupId, 3000, " "), ["participants", 1, "displayName"]);
    const input = guestBill(groupId, 3000);
    await aliceActor.createExpense(input);
    const money = await openedMoney(brunoActor, input.expenseId);
    const guest = guestFromMoney(money);
    for (const displayName of [undefined, null]) {
      const json = JSON.stringify({ ...money, participants: [money.participants[0], { ...guest, displayName }] });
      expect(decodeMoneyV1(json)).toMatchObject({ ok: false, issue: { path: ["participants", 1, "displayName"] } });
    }
    await expectNets([aliceActor, brunoActor], groupId, [[alice.id, 1500], [guest.guestId, -1500]]);
  });

  it("a user participant with a missing or malformed userId fails with invalid_payload and keeps the version", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    const input = guestBill(groupId, 1000);
    const created = await aliceActor.createExpense(input);
    const money = await openedMoney(brunoActor, input.expenseId);
    const participants = [money.participants[0], { kind: "user" }];
    const cases = [
      { ...money, participants, shares: [1000, 0] },
      { ...money, participants, payers: [{ participantIndex: 0, amountCents: 500 }, { participantIndex: 1, amountCents: 500 }] },
    ];
    for (const missing of cases) {
      expect(decodeMoneyV1(JSON.stringify(missing))).toMatchObject({ ok: false, issue: { path: ["participants", 1, "userId"] } });
    }

    const malformed = newExpense(groupId, [alice.id, "nao-e-um-uuid"], 1000);
    await expectPayloadRefused(malformed, ["participants", 1, "userId"]);
    await expect(aliceActor.editExpense({ ...editOf(input, 1), payload: malformed.payload }))
      .rejects.toMatchObject({ code: "invalid_payload", cause: { path: ["participants", 1, "userId"] } });
    const state = await brunoActor.sync(groupId);
    expect(state.lastSeq).toBe(created.ledgerVersion);
    expect(state.expenses.get(input.expenseId)?.lastVersionNo).toBe(1);
    await expectNets([aliceActor, brunoActor], groupId, [[alice.id, 500], [guestFromMoney(money).guestId, -500]]);
  });

  it("an edit that drops an existing guest's name fails with invalid_payload and keeps the bill editable", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    const input = guestBill(groupId, 3000);
    const created = await aliceActor.createExpense(input);
    const money = await openedMoney(brunoActor, input.expenseId);
    const guest = guestFromMoney(money);
    for (const displayName of [undefined, null]) {
      const json = JSON.stringify({ ...money, participants: [money.participants[0], { ...guest, displayName }] });
      expect(decodeMoneyV1(json)).toMatchObject({ ok: false, issue: { path: ["participants", 1, "displayName"] } });
    }
    const blank = guestBill(groupId, 3000, " ", guest.guestId);
    await expect(aliceActor.editExpense({ ...editOf(input, 1), payload: blank.payload }))
      .rejects.toMatchObject({ code: "invalid_payload", cause: { path: ["participants", 1, "displayName"] } });
    expect((await brunoActor.sync(groupId)).lastSeq).toBe(created.ledgerVersion);

    const renamed = guestBill(groupId, 3000, "Zé Cardoso", guest.guestId);
    expect((await aliceActor.editExpense({ ...editOf(input, 1), payload: renamed.payload })).versionNo).toBe(2);
    const edited = await openedMoney(brunoActor, input.expenseId);
    expect(guestFromMoney(edited)).toEqual({ ...guest, displayName: "Zé Cardoso" });
    await expectNets([aliceActor, brunoActor], groupId, [[alice.id, 1500], [guest.guestId, -1500]]);
  });

  describe("authored split method", () => {
    it("round-trips the method the author chose", async () => {
      const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
      const input = newExpense(groupId, [alice.id, bruno.id], 10000);
      await aliceActor.createExpense({ ...input, payload: { ...input.payload, splitMethod: "percentage" } });
      expect((await encryptedDetail(brunoActor, input)).current.payload.splitMethod).toBe("percentage");
      await expectNets([aliceActor, brunoActor], groupId, [[alice.id, 5000], [bruno.id, -5000]]);
    });

    it("normalizes an unauthored method to canonical null", async () => {
      const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
      const input = newExpense(groupId, [alice.id, bruno.id], 8000);
      await aliceActor.createExpense(input);
      expect((await brunoActor.history(input.expenseId)).contents.get(1)?.splitMethod).toBeNull();
      expect((await encryptedDetail(brunoActor, input)).current.payload.splitMethod ?? null).toBeNull();
      await expectNets([aliceActor, brunoActor], groupId, [[alice.id, 4000], [bruno.id, -4000]]);
    });

    it("rejects a method the division controls cannot produce", async () => {
      const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
      const input = newExpense(groupId, [alice.id, bruno.id], 1000);
      await aliceActor.createExpense(input);
      const content = (await brunoActor.history(input.expenseId)).contents.get(1);
      if (!content) throw new Error("Verified content missing");
      expect(decodeContentV1(JSON.stringify({ ...content, splitMethod: "weighted" })))
        .toMatchObject({ ok: false, issue: { path: ["splitMethod"] } });
      await expectNets([aliceActor, brunoActor], groupId, [[alice.id, 500], [bruno.id, -500]]);
    });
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

describe.skipIf(!isIntegrationTestReady)("signed expense history after decline", () => {
  it.each([false, true])("keeps the signed history and net when an invited payer=%s declines", async (payer) => {
    const [owner, member, invitee] = await createTestUsers(3);
    const [author, observer, invited] = await Promise.all([owner, member, invitee].map(createE2eeActor));
    const groupId = await createKeyedGroup({ owner, accepted: [member], invited: [invitee] });
    const input = newExpense(groupId, [owner.id, member.id, invitee.id], 3000);
    if (payer) input.payload.payers = [{ participantIndex: 0, amountCents: 2200 }, { participantIndex: 2, amountCents: 800 }];
    await author.createExpense(input);
    const before = await observer.history(input.expenseId);

    expect((await invited.client.rpc("decline_invitation", { p_group_id: groupId })).error).toBeNull();
    const after = await observer.history(input.expenseId);
    expect(after).toEqual(before);
    const state = await observer.sync(groupId);
    expect(state.members.get(invitee.id)).toBe("departed");
    expect(state.expenses.get(input.expenseId)?.current).toMatchObject({ lifecycle: "active", versionNo: 1 });
    expect(await expenseEvents(input)).toEqual(["expense_created"]);
    await expect(invited.history(input.expenseId)).rejects.toMatchObject({ code: "not_a_member" });
    const nets = [[owner.id, payer ? 1200 : 2000], [member.id, -1000], [invitee.id, payer ? -200 : -1000]] as const;
    await expectNets([author, observer], groupId, nets);

    await author.rotate(groupId);
    const unfrozen = { ...editOf(input, 1), payload: { ...input.payload, shares: [900, 1000, 1100] } };
    await expect(author.editExpense(unfrozen)).rejects.toMatchObject({ code: "former_member_balance" });
    expect(await observer.history(input.expenseId)).toEqual(before);
    const stored = await (await author.prepareEdit(unfrozen)).send();
    expect((await observer.sync(groupId)).expenses.get(input.expenseId)?.versions.at(-1))
      .toMatchObject({ seq: stored.ledgerVersion, reason: "departed_member_net_change" });
    await expectNets([author, observer], groupId, nets);
    expect((await author.deleteExpense(input)).versionNo).toBe(3);
    await expectNets([author, observer], groupId, []);
  });

  it("two declines and a repeated decline never rewrite the expense or create guest slots", async () => {
    const [owner, member, first, second] = await createTestUsers(4);
    const [author, observer, firstInvite, secondInvite] = await Promise.all(
      [owner, member, first, second].map(createE2eeActor),
    );
    const groupId = await createKeyedGroup({ owner, accepted: [member], invited: [first, second] });
    const input = newExpense(groupId, [owner.id, member.id, first.id, second.id], 4000);
    await author.createExpense(input);
    const before = await observer.history(input.expenseId);
    for (const invitee of [firstInvite, secondInvite]) {
      expect((await invitee.client.rpc("decline_invitation", { p_group_id: groupId })).error).toBeNull();
      expect(await observer.history(input.expenseId)).toEqual(before);
    }
    await author.rotate(groupId);
    const reinvite = await inviteArgs(owner, groupId, first.id);
    expect((await author.client.rpc("invite_member", reinvite)).error).toBeNull();
    expect((await firstInvite.client.rpc("decline_invitation", { p_group_id: groupId })).error).toBeNull();
    const final = await observer.sync(groupId);
    expect(final.members.get(first.id)).toBe("departed");
    expect(final.members.get(second.id)).toBe("departed");
    expect(final.guestOwners.size).toBe(0);
    expect(await observer.history(input.expenseId)).toEqual(before);
    expect(await expenseEvents(input)).toEqual(["expense_created"]);
    await expectNets([author, observer], groupId, [[owner.id, 3000], [member.id, -1000], [first.id, -1000], [second.id, -1000]]);
  });

  it("keeps an already deleted bill deleted until the original invited participant accepts", async () => {
    const [owner, member, invitee] = await createTestUsers(3);
    const [author, observer, invited] = await Promise.all([owner, member, invitee].map(createE2eeActor));
    const groupId = await createKeyedGroup({ owner, accepted: [member], invited: [invitee] });
    const input = newExpense(groupId, [owner.id, invitee.id], 2000);
    await author.createExpense(input);
    await author.deleteExpense(input);
    const deleted = await observer.history(input.expenseId);

    expect((await invited.client.rpc("decline_invitation", { p_group_id: groupId })).error).toBeNull();
    await author.rotate(groupId);
    await expect(author.restoreExpense(input)).rejects.toMatchObject({ code: "participant_not_member" });
    await expectNets([author, observer], groupId, []);
    expect(await observer.history(input.expenseId)).toEqual(deleted);
    expect(await expenseEvents(input)).toEqual(["expense_created", "expense_deleted"]);

    const reinvite = await inviteArgs(owner, groupId, invitee.id);
    expect((await author.client.rpc("invite_member", reinvite)).error).toBeNull();
    await expect(author.restoreExpense(input)).rejects.toMatchObject({ code: "participant_not_member" });
    await acceptInvitation(invitee, groupId);
    expect((await author.restoreExpense(input)).versionNo).toBe(3);
    const history = await invited.history(input.expenseId);
    expect(history.chainValid).toBe(true);
    expect(history.versions.map(({ lifecycle, moneyJson }) => [lifecycle, moneyJson])).toEqual(
      ["active", "deleted", "active"].map((lifecycle) => [lifecycle, deleted.versions[0]?.moneyJson]),
    );
    await expectNets([author, observer, invited], groupId, [[owner.id, 1000], [invitee.id, -1000]]);
  });
});

describe.skipIf(!isIntegrationTestReady)("expense operation authorization matrix", () => {
  it("unknown or cross-group expense returns expense_not_found on edit, delete, and restore", async () => {
    const [owner, member] = await createTestUsers(2);
    const [author, observer] = await Promise.all([owner, member].map(createE2eeActor));
    const [groupId, otherGroup] = await Promise.all([0, 1].map(() => createKeyedGroup({ owner, accepted: [member] })));
    const input = newExpense(groupId, [owner.id, member.id], 1000);
    await author.createExpense(input);
    const unknown = { ...input, expenseId: crypto.randomUUID() };
    await Promise.all([
      expect(author.editExpense(editOf(unknown, 1))).rejects.toMatchObject({ code: "expense_not_found" }),
      expect(author.deleteExpense(unknown)).rejects.toMatchObject({ code: "expense_not_found" }),
      expect(author.restoreExpense(unknown)).rejects.toMatchObject({ code: "expense_not_found" }),
    ]);
    await expect(author.history(unknown.expenseId)).rejects.toMatchObject({ code: "not_a_member" });

    const activeProposals = await Promise.all([author.prepareEdit(editOf(input, 1)), author.prepareDeletion(input)]);
    await author.deleteExpense(input);
    const restore = await author.prepareRestore(input);
    for (const { args } of [...activeProposals, restore]) {
      expect(await expectRpcError(author.client.rpc("append_expense_version", { ...args, p_expense_id: unknown.expenseId })))
        .toBe("expense_not_found");
      expect(await expectRpcError(author.client.rpc("append_expense_version", { ...args, p_group_id: otherGroup })))
        .toBe("expense_not_found");
    }
    expect((await observer.history(input.expenseId)).versions.map(({ versionNo }) => versionNo)).toEqual([1, 2]);
    expect((await observer.sync(otherGroup)).expenses.size).toBe(0);
    expect(await expenseEvents(input)).toEqual(["expense_created", "expense_deleted"]);
    await expectNets([author, observer], groupId, []);
  });

  it("enforces complete authorization matrix across all actor rows for active and deleted expense", async () => {
    const [creator, participant, acceptedNonParty, invitedMember, outsiderUser] = await createTestUsers(5);
    const [author, party, nonParty, invited, stranger] = await Promise.all(
      [creator, participant, acceptedNonParty, invitedMember, outsiderUser].map(createE2eeActor),
    );
    const groupId = await createKeyedGroup({ owner: creator, accepted: [participant, acceptedNonParty], invited: [invitedMember] });
    const input = newExpense(groupId, [creator.id, participant.id], 2000);
    const created = await author.createExpense(input);
    const editor = editOf(input, 1);
    const peers = [author, party, nonParty];

    for (const actor of [nonParty, invited, stranger]) {
      const signer = actor === stranger ? author : actor;
      const expected = actor === nonParty ? "not_expense_party" : "not_a_member";
      const proposals = await Promise.all([signer.prepareEdit(editor), signer.prepareDeletion(input)]);
      for (const { args } of proposals) {
        expect(await expectRpcError(actor.client.rpc("append_expense_version", args))).toBe(expected);
        expect((await party.sync(groupId)).lastSeq).toBe(created.ledgerVersion);
      }
    }
    expect(await expenseEvents(input)).toEqual(["expense_created"]);
    await expectNets(peers, groupId, [[creator.id, 1000], [participant.id, -1000]]);
    expect((await party.editExpense(editor)).versionNo).toBe(2);
    expect((await author.editExpense(editOf(input, 2))).versionNo).toBe(3);
    const deleted = await party.deleteExpense(input);
    expect(deleted.versionNo).toBe(4);

    const { args: invitedRestore } = await author.prepareRestore(input);
    for (const actor of [nonParty, invited, stranger]) {
      const args = actor === nonParty ? (await nonParty.prepareRestore(input)).args : invitedRestore;
      expect(await expectRpcError(actor.client.rpc("append_expense_version", args)))
        .toBe(actor === nonParty ? "not_expense_party" : "not_a_member");
      expect((await party.sync(groupId)).lastSeq).toBe(deleted.ledgerVersion);
    }
    expect(await expenseEvents(input)).toEqual(["expense_created", "expense_edited", "expense_edited", "expense_deleted"]);
    await expectNets(peers, groupId, []);
    expect((await party.restoreExpense(input)).versionNo).toBe(5);
    expect((await author.deleteExpense(input)).versionNo).toBe(6);
    expect((await author.restoreExpense(input)).versionNo).toBe(7);
    const history = await nonParty.history(input.expenseId);
    expect(history.chainValid).toBe(true);
    expect(history.versions.map(({ authorId, lifecycle }) => [authorId, lifecycle])).toEqual([
      [creator.id, "active"], [participant.id, "active"], [creator.id, "active"], [participant.id, "deleted"],
      [participant.id, "active"], [creator.id, "deleted"], [creator.id, "active"],
    ]);
    await expectNets(peers, groupId, [[creator.id, 1000], [participant.id, -1000]]);
  });

  it("enforces not_a_member on departed creator and departed participant", async () => {
    const [creator, participant, member] = await createTestUsers(3);
    const [author, party, observer] = await Promise.all([creator, participant, member].map(createE2eeActor));
    const groupId = await createKeyedGroup({ owner: creator, accepted: [participant, member] });
    const active = newExpense(groupId, [creator.id, participant.id], 2000);
    const deleted = newExpense(groupId, [creator.id, participant.id], 2000);
    await author.createExpense(active);
    await author.createExpense(deleted);
    await author.deleteExpense(deleted);
    const prepare = (actor: E2eeActor) => Promise.all([
      actor.prepareEdit(editOf(active, 1)), actor.prepareDeletion(active), actor.prepareRestore(deleted),
    ]);
    const [partyWrites, authorWrites] = await Promise.all([prepare(party), prepare(author)]);
    for (const [actor, writes] of [[party, partyWrites], [author, authorWrites]] as const) {
      await withPg((pg) => pg.query("delete from public.group_members where group_id = $1 and user_id = $2", [groupId, actor.userId]));
      for (const write of writes) await expect(write.send()).rejects.toMatchObject({ code: "not_a_member" });
      await expect(actor.history(active.expenseId)).rejects.toMatchObject({ code: "not_a_member" });
    }
    const state = await observer.sync(groupId);
    expect([state.members.get(party.userId), state.members.get(author.userId)]).toEqual(["departed", "departed"]);
    expect(await expenseEvents(active)).toEqual(["expense_created"]);
    expect(await expenseEvents(deleted)).toEqual(["expense_created", "expense_deleted"]);
    expect((await observer.history(active.expenseId)).versions.map(({ versionNo }) => versionNo)).toEqual([1]);
    expect((await observer.history(deleted.expenseId)).versions.map(({ versionNo }) => versionNo)).toEqual([1, 2]);
    await expectNets([observer], groupId, [[creator.id, 1000], [participant.id, -1000]]);
  });

  it("a claimed guest gets the net, but writes require an explicit user on the latest valid version", async () => {
    const [creator, claimant] = await createTestUsers(2);
    const [author, claimed] = await Promise.all([creator, claimant].map(createE2eeActor));
    const groupId = await createKeyedGroup({ owner: creator, accepted: [claimant] });
    const guestId = crypto.randomUUID();
    const displayName = "Convidado";
    const input = newExpense(groupId, [creator.id], 2000);
    input.payload.participants.push({ kind: "guest", guestId, displayName });
    input.payload.shares = [1000, 1000];
    const created = await author.createExpense(input);
    const billAsUsers = {
      ...input, payload: equalSplitPayload([creator.id, claimant.id], 2000),
    };
    const deny = async () => {
      await expect(claimed.editExpense(editOf(billAsUsers, 1))).rejects.toMatchObject({ code: "not_expense_party" });
      await expect(claimed.deleteExpense(input)).rejects.toMatchObject({ code: "not_expense_party" });
      const { args } = await claimed.prepareEdit(editOf(billAsUsers, 1));
      expect(await expectRpcError(claimed.client.rpc("append_expense_version", args))).toBe("not_expense_party");
    };
    await deny();
    const credential = await (await prepareActorClaim(author, {
      groupId, guestId, versionNo: created.versionNo, epoch: 1,
      preview: { v: 1, displayName, expenseTitle: input.header.title, shareCents: 1000 },
    })).send();
    await claimed.claimGuest(credential);
    await deny();
    await expectNets([author, claimed], groupId, [[creator.id, 1000], [claimant.id, -1000]]);
    expect(await expenseEvents(input)).toEqual(["expense_created", "guest_claimed"]);

    expect((await author.editExpense(editOf(billAsUsers, 1))).versionNo).toBe(2);
    expect((await claimed.editExpense(editOf(billAsUsers, 2))).versionNo).toBe(3);
    expect((await claimed.deleteExpense(input)).versionNo).toBe(4);
    expect((await claimed.restoreExpense(input)).versionNo).toBe(5);
    await expectNets([author, claimed], groupId, [[creator.id, 1000], [claimant.id, -1000]]);

    const solo = { ...input, payload: equalSplitPayload([creator.id], 2000) };
    await author.editExpense(editOf(solo, 5));
    await expect(claimed.editExpense(editOf(billAsUsers, 6))).rejects.toMatchObject({ code: "not_expense_party" });
    const rejected = await (await claimed.prepareEdit(editOf(billAsUsers, 6))).send();
    for (const actor of [author, claimed]) {
      const entry = (await actor.sync(groupId)).expenses.get(input.expenseId);
      expect(entry?.current?.versionNo).toBe(6);
      expect(entry?.versions.at(-1)).toMatchObject({ seq: rejected.ledgerVersion, reason: "editor_not_allowed" });
    }
    await expectNets([author, claimed], groupId, []);
  });
});
