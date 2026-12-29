import type { SeededUser } from "../e2e/seed-helper";
import { formatBRL } from "../src/shared/kernel/cents";
import {
  type ExpenseRow,
  type LedgerFact,
  projectBalances,
  projectTransfers,
} from "../src/test/ledger-model";
import type { ExpensePayload, ParticipantRef } from "../src/ledger/domain/expense-record";
import type { ExpenseType } from "../src/ledger/domain/expense-record";
import { openActorGroupMetadata } from "../src/test/e2ee-actor-rpc";
import { ledgerActionId } from "../src/test/walk-driver";
import type { ExpenseHeader } from "../src/ledger/domain/expense-record";
import { archiveBotGroup, createBotGroup, isVerified, verifyActors } from "./actors";
import { botGroupKind, listBotGroups, TRIP_GROUP_PREFIX, tripCreator, type Troupe } from "./bots";
import { firstName, note } from "./diary";

const DIARY_NOTES_PER_RUN = 2;
const PAGE_SIZE = 1000;
export interface PagedRead<T> {
  data: T[] | null;
  error: { message: string } | null;
  count: number | null;
}

/** Reads every row a paged query matches, one PAGE_SIZE range at a time. */
export async function readEveryRow<T>(
  what: string,
  page: (from: number, to: number) => PromiseLike<PagedRead<T>>,
): Promise<T[]> {
  const rows: T[] = [];
  while (true) {
    const result = await page(rows.length, rows.length + PAGE_SIZE - 1);
    if (result.error) {
      throw new Error(`${what} failed: ${result.error.message}`);
    }
    if (result.count === null) {
      throw new Error(`${what} failed: PostgREST returned no exact count`);
    }
    const batch = result.data ?? [];
    rows.push(...batch);
    if (rows.length >= result.count) {
      return rows;
    }
    if (batch.length === 0) {
      throw new Error(`${what} stopped early: ${rows.length} of ${result.count} rows`);
    }
  }
}

export interface ExpenseRecord {
  expenseId: string;
  clientId: string;
  status: "active" | "deleted";
  versionNo: number;
  occurredOn: string;
  title: string;
  expenseType: ExpenseType;
  totalCents: number;
  serviceFeeBps: number;
  fixedFeeCents: number;
  payload: ExpensePayload;
}

export interface SettlementRecord {
  settlementId: string;
  operationId: string;
  status: "confirmed" | "voided";
  fromUserId: string;
  toUserId: string;
  amountCents: number;
}

export interface TripState {
  facts: LedgerFact[];
  expenses: ExpenseRecord[];
  settlements: SettlementRecord[];
}

export interface TripContext {
  troupe: Troupe;
  groupId: string;
  tripIndex: number;
  members: SeededUser[];
  state: TripState;
  /** Step facts this run may still write to the diary, across chapters. */
  notesLeft: number;
}

/**
 * What the fact math and the done checks read. The offline simulation
 * (trips.ambient.test.ts) builds exactly this — no troupe, no diary budget,
 * and members known by id only.
 */
export type TripModelContext = Pick<TripContext, "groupId" | "state"> & {
  members: ReadonlyArray<{ id: string }>;
};

export interface CreateSpec {
  title: string;
  totalCents: number;
  /** member indexes, in payload order */
  participants: number[];
  shares: number[];
  payers: { participantIndex: number; amountCents: number }[];
  serviceFeeBps?: number;
  fixedFeeCents?: number;
}

export type TripStep =
  | { key: string; kind: "create"; actor: number; spec: (ctx: TripModelContext) => CreateSpec }
  | {
      key: string;
      kind: "edit";
      actor: number;
      targetKey: string;
      title?: string;
      mutate: (payload: ExpensePayload) => ExpensePayload;
    }
  | { key: string; kind: "delete"; actor: number; targetKey: string }
  | { key: string; kind: "restore"; actor: number; targetKey: string }
  | {
      key: string;
      kind: "settle";
      actor: number;
      from: number;
      to: number;
      amount: (ctx: TripModelContext) => number;
      allowOverpay?: boolean;
    }
  | { key: string; kind: "void"; actor: number; targetKey: string }
  | { key: string; kind: "settleAll" }
  | { key: string; kind: "probe"; run: (ctx: TripContext) => Promise<void> };

export interface Trip {
  name: string;
  memberCount: number;
  steps: TripStep[];
}

export const factId = ledgerActionId;

export function netOf(ctx: TripModelContext, member: number): number {
  const id = ctx.members[member].id;
  return projectBalances(ctx.state.facts).find((row) => row.participantId === id)?.netCents ?? 0;
}

export function debt(ctx: TripModelContext, member: number): number {
  return Math.max(0, -netOf(ctx, member));
}

export function owed(ctx: TripModelContext, member: number): number {
  return Math.max(0, netOf(ctx, member));
}

function rowsFromPayload(payload: ExpensePayload): ExpenseRow[] {
  return payload.participants.map((participant, index) => {
    if (participant.kind !== "user") {
      throw new Error("trip expense has a guest participant; trips are user only");
    }
    return {
      participantId: participant.userId,
      shareCents: payload.shares[index],
      paidCents: payload.payers
        .filter((payer) => payer.participantIndex === index)
        .reduce((sum, payer) => sum + payer.amountCents, 0),
    };
  });
}

function rebuildFacts(state: TripState): void {
  state.facts = [
    ...state.expenses.map((expense): LedgerFact => ({
      kind: "expense", expenseId: expense.expenseId, clientId: expense.clientId,
      status: expense.status, versionNo: expense.versionNo, rows: rowsFromPayload(expense.payload),
    })),
    ...state.settlements.map((settlement): LedgerFact => ({ kind: "settlement", ...settlement })),
  ];
}

export async function replayTrip(troupe: Troupe, groupId: string): Promise<TripState> {
  const actor = await troupe.actorFor(troupe.bots[0].id);
  const ledger = await actor.sync(groupId);
  if (!isVerified(ledger)) throw new Error(`trip ${groupId} contains invalid facts`);
  const expenses = await Promise.all([...ledger.expenses].map(async ([expenseId, entry]): Promise<ExpenseRecord> => {
    const current = entry.current;
    if (!current) throw new Error(`trip ${groupId} has no current version of ${expenseId}`);
    const history = await actor.history(expenseId);
    const content = history.contents.get(current.versionNo);
    if (!history.chainValid || !content) throw new Error(`trip ${groupId} has unverifiable content for ${expenseId}`);
    return {
      expenseId, clientId: expenseId, status: current.lifecycle, versionNo: current.versionNo,
      occurredOn: content.occurredOn, title: content.title, expenseType: current.money.expenseType,
      totalCents: current.money.totalCents, serviceFeeBps: content.serviceFeeBasisPoints,
      fixedFeeCents: content.fixedFeeCents,
      payload: {
        items: content.items.map(({ icon, ...item }) => ({ ...item, icon: icon ?? undefined })),
        itemAssignments: content.itemAssignments,
        participants: current.money.participants, shares: current.money.shares, payers: current.money.payers,
      },
    };
  }));
  const settlements = [...ledger.settlements.values()].map((payment): SettlementRecord => {
    if (payment.fromKind !== "user") throw new Error(`trip ${groupId} contains a guest payment`);
    return {
      settlementId: payment.settlementId, operationId: payment.operationId,
      fromUserId: payment.fromId, toUserId: payment.toUserId, amountCents: payment.amountCents,
      status: payment.voided ? "voided" : "confirmed",
    };
  });
  const state = { facts: [], expenses, settlements };
  rebuildFacts(state);
  return state;
}

export async function verifyAgainstProduction(ctx: TripContext, label: string): Promise<void> {
  const actors = await Promise.all(ctx.members.map((member) => ctx.troupe.actorFor(member.id)));
  try {
    await verifyActors({ groupId: ctx.groupId, actors, facts: ctx.state.facts });
  } catch (cause) {
    throw new Error(`trip ${ctx.groupId} diverged at ${label}`, { cause });
  }
}

export function expenseFor(ctx: TripModelContext, key: string): ExpenseRecord {
  const clientId = factId(ctx.groupId, key);
  const record = ctx.state.expenses.find((expense) => expense.clientId === clientId);
  if (!record) {
    throw new Error(`trip step ${key} has no expense to work on`);
  }
  return record;
}

function settlementFor(ctx: TripModelContext, key: string): SettlementRecord | undefined {
  const operationId = factId(ctx.groupId, key);
  return ctx.state.settlements.find((settlement) => settlement.operationId === operationId);
}

function closeSettlementCount(ctx: TripModelContext): number {
  let count = 0;
  while (settlementFor(ctx, `close-${count}`)) {
    count += 1;
  }
  return count;
}

function durableIndex(ctx: TripModelContext, trip: Trip): number {
  let last = -1;
  trip.steps.forEach((step, index) => {
    switch (step.kind) {
      case "create":
        if (ctx.state.expenses.some((e) => e.clientId === factId(ctx.groupId, step.key))) {
          last = index;
        }
        break;
      case "edit":
      case "delete":
      case "restore": {
        const target = ctx.state.expenses.find((e) => e.clientId === factId(ctx.groupId, step.targetKey));
        const version = trip.steps.slice(0, index+1).filter((prior) =>
          (prior.kind === "edit" || prior.kind === "delete" || prior.kind === "restore") &&
          prior.targetKey === step.targetKey).length + 1;
        if (target && target.versionNo >= version) last = index;
        break;
      }
      case "settle":
        if (settlementFor(ctx, step.key)) last = index;
        break;
      case "void":
        if (settlementFor(ctx, step.targetKey)?.status === "voided") last = index;
        break;
      default:
        break;
    }
  });
  return last;
}

function isDone(
  ctx: TripModelContext,
  step: TripStep,
  index: number,
  durable: number,
  restorable: Set<string>,
): boolean {
  // The close only ends when nothing is owed, whatever else has happened.
  if (step.kind === "settleAll") {
    return projectTransfers(ctx.state.facts).length === 0;
  }
  if (index <= durable) {
    return true;
  }
  switch (step.kind) {
    case "create":
      return ctx.state.expenses.some(
        (expense) => expense.clientId === factId(ctx.groupId, step.key),
      );
    case "edit":
      return expenseFor(ctx, step.targetKey).versionNo > 1;
    case "delete":
      return expenseFor(ctx, step.targetKey).status === "deleted";
    case "restore":
      return restorable.has(step.targetKey) && expenseFor(ctx, step.targetKey).status === "active";
    case "settle":
      // Nothing left between these two counts as settled, not as pending.
      return settlementFor(ctx, step.key) !== undefined || step.amount(ctx) < 1;
    case "void":
      return settlementFor(ctx, step.targetKey)?.status === "voided";
    case "probe":
      return false;
  }
}

/** Steps still to run, in script order. Probes never count as pending. */
export function pendingSteps(ctx: TripModelContext, trip: Trip): TripStep[] {
  const restorable = new Set<string>();
  const durable = durableIndex(ctx, trip);
  const pending: TripStep[] = [];
  trip.steps.forEach((step, index) => {
    if (step.kind === "probe") return;
    try {
      if (isDone(ctx, step, index, durable, restorable)) {
        if (step.kind === "delete") restorable.add(step.targetKey);
        return;
      }
    } catch {
      // A step whose target does not exist yet is pending by definition.
      pending.push(step);
      return;
    }
    pending.push(step);
  });
  return pending;
}

export function expenseHeader(record: ExpenseRecord): ExpenseHeader {
  return {
    title: record.title, occurredOn: record.occurredOn, merchantName: null,
    expenseType: record.expenseType, totalCents: record.totalCents,
    serviceFeeBasisPoints: record.serviceFeeBps, fixedFeeCents: record.fixedFeeCents, discountCents: 0,
  };
}

async function recordSettlement(
  ctx: TripContext,
  actor: number,
  key: string,
  fromMember: number,
  toMember: number,
  amountCents: number,
  allowOverpay: boolean,
): Promise<void> {
  const id = factId(ctx.groupId, key);
  const fromId = ctx.members[fromMember].id;
  const toUserId = ctx.members[toMember].id;
  const signer = await ctx.troupe.actorFor(ctx.members[actor].id);
  await signer.recordSettlement({
    groupId: ctx.groupId, settlementId: id, operationId: id, fromKind: "user",
    fromId, toUserId, amountCents, allowOverpay,
  });
  ctx.state.settlements.push({
    settlementId: id, operationId: id, fromUserId: fromId, toUserId, amountCents, status: "confirmed",
  });
}

function memberIndexOf(ctx: TripContext, userId: string): number {
  const index = ctx.members.findIndex((member) => member.id === userId);
  if (index < 0) {
    throw new Error(`trip settlement names ${userId}, who is not on this trip`);
  }
  return index;
}

export async function runPendingSteps(
  ctx: TripContext,
  trip: Trip,
  maxFactSteps: number,
): Promise<number> {
  const restorable = new Set<string>();
  let executed = 0;

  for (const [index, step] of trip.steps.entries()) {
    if (step.kind === "probe") {
      // Probes assert a guardrail without writing a fact, and only make
      // sense once everything before them has actually happened.
      const earlierPending = pendingSteps(ctx, trip).some(
        (pending) => trip.steps.indexOf(pending) < index,
      );
      if (earlierPending) continue;
      await step.run(ctx);
      continue;
    }

    let done = false;
    try {
      done = isDone(ctx, step, index, durableIndex(ctx, trip), restorable);
    } catch {
      done = false;
    }
    if (done) {
      if (step.kind === "delete") restorable.add(step.targetKey);
      continue;
    }
    if (executed >= maxFactSteps) break;

    switch (step.kind) {
      case "create": {
        const spec = step.spec(ctx);
        const participants: ParticipantRef[] = spec.participants.map((member) => ({
          kind: "user",
          userId: ctx.members[member].id,
        }));
        const payload: ExpensePayload = {
          items: [],
          participants,
          shares: spec.shares,
          payers: spec.payers,
          itemAssignments: null,
        };
        const id = factId(ctx.groupId, step.key);
        const record: ExpenseRecord = {
          expenseId: id, clientId: id, status: "active", versionNo: 1, title: spec.title,
          occurredOn: new Date().toISOString().slice(0, 10), expenseType: "single_amount",
          totalCents: spec.totalCents, serviceFeeBps: 0, fixedFeeCents: 0, payload,
        };
        const actor = await ctx.troupe.actorFor(ctx.members[step.actor].id);
        await actor.createExpense({
          groupId: ctx.groupId, expenseId: id, clientId: id, header: expenseHeader(record), payload,
          assignmentRoomId: null, receiptAccessKey: null,
        });
        ctx.state.expenses.push(record);
        if (ctx.notesLeft > 0) {
          note(
            `${firstName(ctx.troupe.bots, ctx.members[step.actor].id)} paid ` +
              `${formatBRL(spec.totalCents)} for "${spec.title}", split ${spec.participants.length} ways`,
          );
          ctx.notesLeft -= 1;
        }
        break;
      }
      case "edit": {
        const record = expenseFor(ctx, step.targetKey);
        const actor = await ctx.troupe.actorFor(ctx.members[step.actor].id);
        const title = step.title ?? record.title;
        const payload = step.mutate(record.payload);
        await actor.editExpense({
          groupId: ctx.groupId, expenseId: record.expenseId, expectedVersionNo: record.versionNo,
          header: { ...expenseHeader(record), title }, payload,
        });
        Object.assign(record, { title, payload, versionNo: record.versionNo + 1 });
        break;
      }
      case "delete":
      case "restore": {
        const actor = await ctx.troupe.actorFor(ctx.members[step.actor].id);
        const record = expenseFor(ctx, step.targetKey);
        const input = { groupId: ctx.groupId, expenseId: record.expenseId };
        if (step.kind === "delete") {
          await actor.deleteExpense(input);
          record.status = "deleted";
          restorable.add(step.targetKey);
        } else {
          await actor.restoreExpense(input);
          record.status = "active";
        }
        record.versionNo++;
        break;
      }
      case "settle": {
        const amountCents = step.amount(ctx);
        if (amountCents < 1) {
          // Nothing left between these two; the arc moves on.
          continue;
        }
        await recordSettlement(
          ctx,
          step.actor,
          step.key,
          step.from,
          step.to,
          amountCents,
          step.allowOverpay ?? false,
        );
        if (ctx.notesLeft > 0) {
          note(
            `${firstName(ctx.troupe.bots, ctx.members[step.from].id)} settled ` +
              `${formatBRL(amountCents)} with ${firstName(ctx.troupe.bots, ctx.members[step.to].id)}`,
          );
          ctx.notesLeft -= 1;
        }
        break;
      }
      case "void": {
        const target = settlementFor(ctx, step.targetKey);
        if (!target) {
          // Its settle step resolved to nothing to pay; there is no
          // settlement to take back.
          continue;
        }
        const actor = await ctx.troupe.actorFor(ctx.members[step.actor].id);
        await actor.voidSettlement({ groupId: ctx.groupId, settlementId: target.settlementId });
        target.status = "voided";
        break;
      }
      case "settleAll": {
        while (executed < maxFactSteps) {
          const transfers = projectTransfers(ctx.state.facts);
          if (transfers.length === 0) break;
          const transfer = transfers[0];
          const from = memberIndexOf(ctx, transfer.fromId);
          const to = memberIndexOf(ctx, transfer.toId);
          const key = `close-${closeSettlementCount(ctx)}`;
          await recordSettlement(ctx, from, key, from, to, transfer.amountCents, false);
          executed += 1;
          rebuildFacts(ctx.state);
          await verifyAgainstProduction(ctx, key);
        }
        continue;
      }
    }

    executed += 1;
    rebuildFacts(ctx.state);
    await verifyAgainstProduction(ctx, step.key);
  }

  if (pendingSteps(ctx, trip).length === 0) {
    const actor = await ctx.troupe.actorFor(ctx.members[0].id);
    await archiveBotGroup(actor, ctx.groupId);
    if (executed > 0) {
      note(
        `Trip ${ctx.tripIndex + 1} settled: every balance back to zero after ` +
          `${ctx.state.facts.length} events`,
      );
    }
  }

  return executed;
}

function tripIndexFromName(name: string): number {
  const match = /#(\d+)$/.exec(name);
  if (!match) {
    throw new Error(`trip group "${name}" has no trip number`);
  }
  return Number(match[1]);
}

async function openTripName(troupe: Troupe, groupId: string): Promise<string> {
  const creator = await troupe.actorFor(tripCreator(troupe.bots).id);
  return (await openActorGroupMetadata(creator, groupId)).group.name;
}

async function newestTrip(troupe: Troupe): Promise<{ groupId: string; name: string } | null> {
  const newest = (await listBotGroups(troupe)).find((group) => botGroupKind(group, troupe) === "trip");
  return newest ? { groupId: newest.id, name: await openTripName(troupe, newest.id) } : null;
}

export async function findOrStartTrip(
  troupe: Troupe,
  trips: readonly Trip[],
  todayUtc: string,
): Promise<TripContext> {
  const newest = await newestTrip(troupe);

  if (newest) {
    const tripIndex = tripIndexFromName(newest.name);
    const trip = trips[tripIndex % trips.length];
    const ctx: TripContext = {
      troupe,
      groupId: newest.groupId,
      tripIndex,
      members: troupe.bots.slice(0, trip.memberCount),
      state: await replayTrip(troupe, newest.groupId),
      notesLeft: DIARY_NOTES_PER_RUN,
    };
    if (pendingSteps(ctx, trip).length > 0 || newest.name.includes(todayUtc)) {
      return ctx;
    }
  }

  const tripIndex = newest ? tripIndexFromName(newest.name) + 1 : 0;
  const trip = trips[tripIndex % trips.length];
  const members = troupe.bots.slice(0, trip.memberCount);
  const name = `${TRIP_GROUP_PREFIX} ${todayUtc} #${tripIndex}`;
  const groupId = await createBotGroup({
    groupId: crypto.randomUUID(), name,
    actors: await Promise.all(members.map((member) => troupe.actorFor(member.id))),
  });
  note(
    `Trip ${tripIndex + 1} started: "${trip.name}" with ` +
      members.map((member) => firstName(troupe.bots, member.id)).join(", "),
  );

  return {
    troupe,
    groupId,
    tripIndex,
    members,
    state: { facts: [], expenses: [], settlements: [] },
    notesLeft: DIARY_NOTES_PER_RUN,
  };
}

