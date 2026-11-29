import type { Client } from "pg";
import { afterEach, beforeAll, expect } from "vitest";

import {
  applyExpenseDelta,
  applySettlementDelta,
  hasUnresolvedParticipants,
} from "@/lib/ledger/apply";
import type { LedgerFact } from "@/lib/ledger/model";
import { transfersFromBalances } from "@/lib/ledger/transfers";
import type { BalanceRow, ExpensePayload, ParticipantKind, Transfer } from "@/types/ledger";

import type { E2eeActor } from "./e2ee-actor";
import { withPg } from "./integration-helpers";
import { isIntegrationTestReady, isTestGroupExempt } from "./integration-setup";
import { compareToModel } from "./walk-driver";

interface BalanceRecord {
  kind: ParticipantKind;
  participant_id: string;
  net_cents: string;
}

interface ExpenseRecord {
  id: string;
  version_no: number;
  payload: ExpensePayload;
}

interface ClaimRecord {
  guest_id: string;
  expense_id: string;
  claimed_by: string;
  claimed_version_no: number;
}

interface SettlementRecord {
  from_user_id: string;
  to_user_id: string;
  amount_cents: number;
}
interface TransferRecord {
  from_kind: ParticipantKind;
  from_id: string;
  to_id: string;
  amount_cents: string;
}

function compareBalances(a: BalanceRow, b: BalanceRow): number {
  if (a.kind !== b.kind) return a.kind < b.kind ? -1 : 1;
  if (a.participantId === b.participantId) return 0;
  return a.participantId < b.participantId ? -1 : 1;
}

function compareTransfers(a: Transfer, b: Transfer): number {
  if (a.fromId !== b.fromId) return a.fromId < b.fromId ? -1 : 1;
  if (a.toId !== b.toId) return a.toId < b.toId ? -1 : 1;
  return a.amountCents - b.amountCents;
}

async function readBalances(client: Client, groupId: string): Promise<BalanceRow[]> {
  const result = await client.query<BalanceRecord>(
    "select kind, participant_id, net_cents::text as net_cents " +
      "from public.group_balances where group_id = $1 order by kind, participant_id",
    [groupId],
  );
  return result.rows.map((row) => ({
    kind: row.kind,
    participantId: row.participant_id,
    netCents: Number(row.net_cents),
  }));
}

async function readActiveExpenses(client: Client, groupId: string): Promise<ExpenseRecord[]> {
  const result = await client.query<ExpenseRecord>(
    "select e.id, ev.version_no, ev.payload " +
      "from public.expenses e " +
      "join public.expense_versions ev on ev.expense_id = e.id and ev.version_no = e.current_version_no " +
      "where e.group_id = $1 and e.status = 'active' order by e.id",
    [groupId],
  );
  return result.rows;
}

async function readClaimMappings(client: Client, groupId: string): Promise<ClaimRecord[]> {
  const result = await client.query<ClaimRecord>(
    "select g.id as guest_id, g.expense_id, g.claimed_by, g.claimed_version_no " +
      "from public.guests g " +
      "join public.expenses e on e.id = g.expense_id " +
      "where e.group_id = $1 and g.claimed_by is not null and g.claimed_version_no is not null",
    [groupId],
  );
  return result.rows;
}

function resolveEffectiveExpensePayload(
  expenseId: string,
  versionNo: number,
  rawPayload: ExpensePayload,
  claims: readonly ClaimRecord[],
): ExpensePayload {
  const matchingClaims = new Map<string, string>();
  for (const c of claims) {
    if (c.expense_id === expenseId && Number(c.claimed_version_no) === versionNo && c.claimed_by) {
      matchingClaims.set(c.guest_id, c.claimed_by);
    }
  }
  if (matchingClaims.size === 0) {
    return rawPayload;
  }
  const participants = rawPayload.participants.map((p) => {
    if (p.kind === "guest" && p.guestId && matchingClaims.has(p.guestId)) {
      return { kind: "user" as const, userId: matchingClaims.get(p.guestId)! };
    }
    return p;
  });
  return {
    ...rawPayload,
    participants,
  };
}

async function readConfirmedSettlements(
  client: Client,
  groupId: string,
): Promise<SettlementRecord[]> {
  const result = await client.query<SettlementRecord>(
    "select from_user_id, to_user_id, amount_cents " +
      "from public.settlements where group_id = $1 and status = 'confirmed' order by id",
    [groupId],
  );
  return result.rows;
}

function checkZeroSum(balances: readonly BalanceRow[], violations: string[]): void {
  const sum = balances.reduce((total, row) => total + row.netCents, 0);
  if (sum !== 0) {
    violations.push(
      `[1] group_balances does not sum to zero: ${sum} (${JSON.stringify(balances)})`,
    );
  }
}

function checkNoZeroRows(balances: readonly BalanceRow[], violations: string[]): void {
  const zeroRows = balances.filter((row) => row.netCents === 0);
  if (zeroRows.length > 0) {
    violations.push(`[2] group_balances holds zero rows: ${JSON.stringify(zeroRows)}`);
  }
}

function balanceKeys(rows: readonly BalanceRow[]): string[] {
  return rows.map((row) => `${row.kind}:${row.participantId}:${row.netCents}`);
}

function checkProjectionMatchesFacts(
  balances: readonly BalanceRow[],
  expenses: readonly ExpenseRecord[],
  settlements: readonly SettlementRecord[],
  claims: readonly ClaimRecord[],
  violations: string[],
): void {
  let expected: BalanceRow[] = [];
  for (const expense of expenses) {
    const effectivePayload = resolveEffectiveExpensePayload(
      expense.id,
      expense.version_no,
      expense.payload,
      claims,
    );
    if (hasUnresolvedParticipants(effectivePayload)) {
      violations.push(
        `[3] active expense ${expense.id} stores a payload with an unresolved participant: ` +
          `${JSON.stringify(effectivePayload.participants)}`,
      );
      continue;
    }
    expected = applyExpenseDelta(expected, effectivePayload, 1);
  }
  for (const settlement of settlements) {
    expected = applySettlementDelta(
      expected,
      {
        fromUserId: settlement.from_user_id,
        toUserId: settlement.to_user_id,
        amountCents: settlement.amount_cents,
      },
      1,
    );
  }
  const actual = balanceKeys([...balances].sort(compareBalances));
  const recomputed = balanceKeys(expected.sort(compareBalances));
  if (actual.join("|") !== recomputed.join("|")) {
    violations.push(
      `[3] group_balances does not match the facts recomputed from payloads and settlements.\n` +
        `  projection: ${JSON.stringify(actual)}\n` +
        `  recomputed: ${JSON.stringify(recomputed)}`,
    );
  }
}


function checkTransfers(
  balances: readonly BalanceRow[],
  transfers: readonly TransferRecord[],
  violations: string[],
): void {
  const sqlTransfers: Transfer[] = transfers.map((row) => ({
    fromKind: row.from_kind,
    fromId: row.from_id,
    toId: row.to_id,
    amountCents: Number(row.amount_cents),
  }));

  const degenerate = sqlTransfers.filter(
    (transfer) => transfer.amountCents < 1 || transfer.fromId === transfer.toId,
  );
  if (degenerate.length > 0) {
    violations.push(`[6] group_transfers produced degenerate rows: ${JSON.stringify(degenerate)}`);
  }

  const nonZeroCount = balances.filter((row) => row.netCents !== 0).length;
  const maxTransfers = Math.max(0, nonZeroCount - 1);
  if (sqlTransfers.length > maxTransfers) {
    violations.push(
      `[6] group_transfers returned ${sqlTransfers.length} rows for ${nonZeroCount} ` +
        `nonzero balances (at most ${maxTransfers} are ever needed)`,
    );
  }

  const remaining = new Map(balances.map((row) => [row.participantId, row.netCents]));
  for (const transfer of sqlTransfers) {
    remaining.set(transfer.fromId, (remaining.get(transfer.fromId) ?? 0) + transfer.amountCents);
    remaining.set(transfer.toId, (remaining.get(transfer.toId) ?? 0) - transfer.amountCents);
  }
  const unsettled = Array.from(remaining).filter(([, net]) => net !== 0);
  if (unsettled.length > 0) {
    violations.push(
      `[6] applying group_transfers left nonzero balances: ${JSON.stringify(unsettled)}`,
    );
  }

  const transferKeys = (rows: readonly Transfer[]): string =>
    rows
      .map((row) => `${row.fromKind}:${row.fromId}>${row.toId}:${row.amountCents}`)
      .join("|");
  const tsTransfers = transferKeys(transfersFromBalances(balances).sort(compareTransfers));
  const sqlSorted = transferKeys([...sqlTransfers].sort(compareTransfers));
  if (sqlSorted !== tsTransfers) {
    violations.push(
      `[6] group_transfers disagrees with transfersFromBalances.\n` +
        `  sql: ${sqlSorted}\n` +
        `  ts: ${tsTransfers}`,
    );
  }
}

async function checkArchivedMembersHaveNoBalance(
  client: Client,
  groupId: string,
  violations: string[],
): Promise<void> {
  const { rows } = await client.query<{ user_id: string }>(
    "select gm.user_id from public.group_members gm " +
      "join public.group_balances gb on gb.group_id = gm.group_id " +
      "and gb.kind = 'user' and gb.participant_id = gm.user_id " +
      "where gm.group_id = $1 and gm.archived_at is not null order by gm.user_id",
    [groupId],
  );
  if (rows.length > 0) {
    violations.push(
      `[7] archived members hold user balances: ${JSON.stringify(rows.map((row) => row.user_id))}`,
    );
  }
}

async function collectViolations(client: Client, groupId: string): Promise<string[]> {
  const violations: string[] = [];

  const balances = await readBalances(client, groupId);
  const expenses = await readActiveExpenses(client, groupId);
  const settlements = await readConfirmedSettlements(client, groupId);
  const claims = await readClaimMappings(client, groupId);
  const transfers = await client.query<TransferRecord>(
    "select from_kind, from_id, to_id, amount_cents::text as amount_cents " +
      "from public.group_transfers($1)",
    [groupId],
  );

  // [1], [2], [3] and [6] below recompute everything from the versioned
  // facts, claim mappings, and settlements. The writable participant copy is
  // deliberately not inspected: it is an acceleration projection, not a fact
  // table, so its drift surfaces through the balance projection it feeds.
  checkZeroSum(balances, violations);
  checkNoZeroRows(balances, violations);
  checkProjectionMatchesFacts(balances, expenses, settlements, claims, violations);
  checkTransfers(balances, transfers.rows, violations);
  await checkArchivedMembersHaveNoBalance(client, groupId, violations);

  return violations;
}
/**
 * Assert every ledger invariant that must hold for a group after any sequence
 * of mutations, successful or rejected. The oracle reads only the versioned
 * expense facts and confirmed settlements; it never trusts the SQL that wrote
 * the projection or any participant-copy table.
 */
export async function assertLedgerInvariants(groupId: string): Promise<void> {
  const violations = await withPg((client) => collectViolations(client, groupId));
  if (violations.length > 0) {
    throw new Error(`Ledger invariants violated for group ${groupId}:\n${violations.join("\n")}`);
  }
}

/**
 * Check the invariants after each test against every group this file created,
 * skipping groups whose ledger_version has not moved since the last sweep.
 * Rejected mutations must leave the ledger as consistent as accepted ones, so
 * this runs regardless of what the test itself asserted, and it finds groups
 * by creation time so a test that calls create_group or get_or_create_dm
 * directly is covered too.
 */
export function assertLedgerInvariantsAfterEach(): void {
  const sweptVersions = new Map<string, string>();
  let startedAt = "";

  beforeAll(async () => {
    if (!isIntegrationTestReady) return;
    startedAt = await withPg(async (client) => {
      const { rows } = await client.query<{ now: string }>("select now()::text as now");
      return rows[0].now;
    });
  });

  afterEach(async () => {
    if (!isIntegrationTestReady) return;
    const failures = await withPg(async (client) => {
      const { rows } = await client.query<{ id: string; ledger_version: string }>(
        "select id, ledger_version::text as ledger_version from public.groups " +
          "where created_at >= $1 order by created_at",
        [startedAt],
      );
      const found: string[] = [];
      for (const row of rows) {
        if (isTestGroupExempt(row.id)) continue;
        if (sweptVersions.get(row.id) === row.ledger_version) continue;
        const violations = await collectViolations(client, row.id);
        sweptVersions.set(row.id, row.ledger_version);
        if (violations.length > 0) {
          found.push(`group ${row.id}:\n${violations.join("\n")}`);
        }
      }
      return found;
    });
    if (failures.length > 0) {
      throw new Error(`Ledger invariants violated:\n${failures.join("\n")}`);
    }
  });
}

export async function assertEncryptedLedgerInvariants(
  actors: readonly E2eeActor[],
  groupId: string,
  expected?: readonly LedgerFact[],
): Promise<void> {
  const [first, ...peers] = actors;
  if (!first) throw new Error("Expected at least one actor");
  const [state, ...peerStates] = await Promise.all(actors.map((actor) => actor.sync(groupId)));
  const projection = first.projection(groupId);
  for (const [index, peer] of peers.entries()) {
    expect(peerStates[index], peer.userId).toEqual(state);
    expect(peer.projection(groupId), peer.userId).toEqual(projection);
  }
  if (expected) expect(compareToModel(projection, expected)).toBeNull();

  const positions = new Set<number>();
  function recordPosition(seq: number) {
    expect(Number.isSafeInteger(seq) && seq > 0 && seq <= state.lastSeq).toBe(true);
    expect(positions.has(seq)).toBe(false);
    positions.add(seq);
  }
  expect(state.groupId).toBe(groupId);
  for (const [expenseId, expense] of state.expenses) {
    let previousSeq = 0;
    for (const [index, version] of expense.versions.entries()) {
      expect(version.versionNo).toBe(index + 1);
      expect(version.seq).toBeGreaterThan(previousSeq);
      recordPosition(version.seq);
      previousSeq = version.seq;
    }
    expect(expense.lastVersionNo).toBe(expense.versions.length);
    if (!expense.current) continue;
    expect(expense.creatorId).toBe(expense.versions[0]?.authorId);
    const { money } = expense.current;
    expect(money.shares.reduce((sum, share) => sum + share, 0)).toBe(money.totalCents);
    expect(money.payers.reduce((sum, payer) => sum + payer.amountCents, 0)).toBe(money.totalCents);
    for (const participant of money.participants) {
      if (participant.kind === "guest") expect(state.guestOwners.get(participant.guestId)).toBe(expenseId);
    }
  }
  const operationIds = new Set<string>();
  for (const [settlementId, settlement] of state.settlements) {
    recordPosition(settlement.seq);
    expect(settlement.settlementId).toBe(settlementId);
    expect(operationIds.has(settlement.operationId)).toBe(false);
    operationIds.add(settlement.operationId);
    if (settlement.voidSeq !== null) {
      expect(settlement.voidSeq).toBeGreaterThan(settlement.seq);
      expect(state.voidVerdicts.get(settlement.voidSeq)?.ok).toBe(true);
    }
  }
  for (const seq of state.voidVerdicts.keys()) recordPosition(seq);
  for (const expenseId of state.guestOwners.values()) expect(state.expenses.has(expenseId)).toBe(true);
  for (const guestId of state.guestClaims.keys()) expect(state.guestOwners.has(guestId)).toBe(true);

  const { balances, pairwiseEdges } = projection;
  expect(balances.reduce((sum, row) => sum + row.netCents, 0)).toBe(0);
  const nets = new Map<string, number>();
  for (const row of balances) {
    expect(Number.isSafeInteger(row.netCents) && row.netCents !== 0).toBe(true);
    expect(nets.has(row.participantId)).toBe(false);
    nets.set(row.participantId, row.netCents);
  }
  for (const edges of [pairwiseEdges, transfersFromBalances(balances)]) {
    const unsettled = new Map(nets);
    for (const edge of edges) {
      expect(Number.isSafeInteger(edge.amountCents) && edge.amountCents > 0).toBe(true);
      expect(edge.fromId).not.toBe(edge.toId);
      unsettled.set(edge.fromId, (unsettled.get(edge.fromId) ?? 0) + edge.amountCents);
      unsettled.set(edge.toId, (unsettled.get(edge.toId) ?? 0) - edge.amountCents);
    }
    expect([...unsettled.values()].every((net) => net === 0)).toBe(true);
  }
}
