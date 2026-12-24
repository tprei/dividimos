import { allocateByWeights, allocateEvenly } from "../src/shared/kernel/allocation";
import { RequestError } from "../src/shared/kernel/request-error";
import type { AppendSettlementInput } from "../src/ledger/application/write-inputs";
import { actorRpcVoid } from "../src/test/e2ee-actor-rpc";
import {
  debt,
  expenseFor,
  expenseHeader,
  factId,
  owed,
  type Trip,
  type TripContext,
} from "./trips";

/**
 * The trips themselves. Each one is a fixed arc: a few expenses with uneven
 * shares and more than one payer, an edit, a delete, a void, a probe that
 * must be refused, and a close that settles every balance back to zero.
 */

function weighted(totalCents: number, weights: number[]): number[] {
  const allocated = allocateByWeights(totalCents, weights);
  if (!allocated.ok) {
    throw new Error(`trip share allocation failed: ${allocated.issue.code}`);
  }
  return [...allocated.value];
}

function evenly(totalCents: number, count: number): number[] {
  const allocated = allocateEvenly(totalCents, count);
  if (!allocated.ok) {
    throw new Error(`trip even split failed: ${allocated.issue.code}`);
  }
  return [...allocated.value];
}

async function expectSlip(run: () => Promise<unknown>, slip: string): Promise<void> {
  try {
    await run();
  } catch (error) {
    if (error instanceof RequestError && error.code === slip) return;
    throw new Error(`trip probe expected ${slip}`, { cause: error });
  }
  throw new Error(`trip probe expected ${slip}, got success`);
}

async function probeSettlement(ctx: TripContext, input: {
  actor: number; from: number; to: number; amountCents: number; slip: "amount_exceeds_debt" | "not_party";
}): Promise<void> {
  const actor = await ctx.troupe.actorFor(ctx.members[input.actor].id);
  const id = factId(ctx.groupId, "p1");
  const payment: AppendSettlementInput = {
    groupId: ctx.groupId, settlementId: id, operationId: id, fromKind: "user",
    fromId: ctx.members[input.from].id, toUserId: ctx.members[input.to].id,
    amountCents: input.amountCents, allowOverpay: false,
  };
  await expectSlip(async () => {
    if (input.slip === "not_party") return (await actor.prepareSettlement(payment)).send();
    return actor.recordSettlement(payment);
  }, input.slip);
}

export const TRIPS: Trip[] = [
  {
    name: "Churrasco de sábado",
    memberCount: 4,
    steps: [
      {
        key: "c1",
        kind: "create",
        actor: 0,
        spec: () => {
          const totalCents = 18_740;
          // Ana fronted most of it and Bruno chipped in less than his share,
          // so the arc starts with a real debt between them.
          const anaPaid = 15_000;
          return {
            title: "Churrasco de sábado",
            totalCents,
            participants: [0, 1, 2, 3],
            shares: weighted(totalCents, [3, 2, 2, 1]),
            payers: [
              { participantIndex: 0, amountCents: anaPaid },
              { participantIndex: 1, amountCents: totalCents - anaPaid },
            ],
          };
        },
      },
      {
        key: "c2",
        kind: "edit",
        actor: 0,
        targetKey: "c1",
        title: "Churrasco de sábado (ajustado)",
        mutate: (payload) => {
          const shares = [...payload.shares];
          shares[1] -= 200;
          shares[2] += 200;
          return { ...payload, shares };
        },
      },
      {
        key: "c3",
        kind: "create",
        actor: 2,
        spec: () => ({
          title: "Gelo e carvão",
          totalCents: 6_400,
          participants: [0, 1, 2, 3],
          shares: evenly(6_400, 4),
          payers: [{ participantIndex: 2, amountCents: 6_400 }],
        }),
      },
      {
        key: "p1",
        kind: "probe",
        run: (ctx) => probeSettlement(ctx, {
          actor: 1, from: 1, to: 0, amountCents: debt(ctx, 1) + 1, slip: "amount_exceeds_debt",
        }),
      },
      {
        key: "s1",
        kind: "settle",
        actor: 1,
        from: 1,
        to: 0,
        amount: (ctx) => Math.min(Math.floor((debt(ctx, 1) * 4) / 10), owed(ctx, 0)),
      },
      { key: "v1", kind: "void", actor: 1, targetKey: "s1" },
      {
        key: "s2",
        kind: "settle",
        actor: 1,
        from: 1,
        to: 0,
        amount: (ctx) => Math.min(debt(ctx, 1), owed(ctx, 0)),
      },
      {
        key: "c4",
        kind: "create",
        actor: 3,
        spec: () => ({
          title: "Pão de alho do Diego",
          totalCents: 1_500,
          participants: [3, 0],
          shares: evenly(1_500, 2),
          payers: [{ participantIndex: 0, amountCents: 1_500 }],
        }),
      },
      { key: "d1", kind: "delete", actor: 3, targetKey: "c4" },
      { key: "close", kind: "settleAll" },
    ],
  },
  {
    name: "Praia com a galera",
    memberCount: 5,
    steps: [
      {
        key: "c1",
        kind: "create",
        actor: 1,
        spec: () => ({
          title: "Aluguel da casa na praia",
          totalCents: 27_000,
          participants: [0, 1, 2, 3, 4],
          shares: weighted(27_000, [2, 2, 1, 1, 1]),
          payers: [
            { participantIndex: 1, amountCents: 20_000 },
            { participantIndex: 4, amountCents: 7_000 },
          ],
        }),
      },
      {
        key: "c2",
        kind: "create",
        actor: 4,
        spec: () => ({
          title: "Feira do fim de semana",
          totalCents: 9_990,
          participants: [4, 2, 3],
          shares: evenly(9_990, 3),
          payers: [{ participantIndex: 0, amountCents: 9_990 }],
        }),
      },
      { key: "d1", kind: "delete", actor: 4, targetKey: "c2" },
      { key: "r1", kind: "restore", actor: 4, targetKey: "c2" },
      {
        key: "p1",
        kind: "probe",
        run: (ctx) => probeSettlement(ctx, {
          actor: 0, from: 2, to: 1, amountCents: 100, slip: "not_party",
        }),
      },
      {
        key: "s1",
        kind: "settle",
        actor: 2,
        from: 2,
        to: 1,
        amount: (ctx) => Math.min(debt(ctx, 2), owed(ctx, 1)),
      },
      {
        key: "s2",
        kind: "settle",
        actor: 3,
        from: 3,
        to: 4,
        allowOverpay: true,
        amount: (ctx) => debt(ctx, 3) + 500,
      },
      { key: "close", kind: "settleAll" },
    ],
  },
  {
    name: "Rachadinha do rolê",
    memberCount: 3,
    steps: [
      {
        key: "c1",
        kind: "create",
        actor: 0,
        spec: () => ({
          title: "Bar do rolê",
          totalCents: 4_321,
          participants: [0, 1, 2],
          shares: [2_000, 1_321, 1_000],
          payers: [{ participantIndex: 0, amountCents: 4_321 }],
        }),
      },
      {
        key: "c2",
        kind: "create",
        actor: 1,
        spec: () => ({
          title: "Uber da volta",
          totalCents: 7_777,
          participants: [0, 1, 2],
          shares: evenly(7_777, 3),
          payers: [
            { participantIndex: 1, amountCents: 5_000 },
            { participantIndex: 2, amountCents: 2_777 },
          ],
        }),
      },
      {
        key: "c3",
        kind: "edit",
        actor: 1,
        targetKey: "c2",
        title: "Uber da volta (com a taxa)",
        mutate: (payload) => payload,
      },
      {
        key: "p1",
        kind: "probe",
        run: async (ctx) => {
          const record = expenseFor(ctx, "c1");
          const actor = await ctx.troupe.actorFor(ctx.members[0].id);
          const { args } = await actor.prepareEdit({
            groupId: ctx.groupId, expenseId: record.expenseId, expectedVersionNo: record.versionNo,
            header: expenseHeader(record), payload: record.payload,
          });
          await expectSlip(async () => {
            actorRpcVoid(await actor.client.rpc("append_expense_version", {
              ...args, p_expected_version_no: record.versionNo - 1,
            }));
          }, "stale_version");
        },
      },
      {
        key: "s1",
        kind: "settle",
        actor: 2,
        from: 2,
        to: 0,
        amount: (ctx) => Math.min(Math.floor(debt(ctx, 2) / 2), owed(ctx, 0)),
      },
      {
        key: "s2",
        kind: "settle",
        actor: 2,
        from: 2,
        to: 0,
        amount: (ctx) => Math.min(debt(ctx, 2), owed(ctx, 0)),
      },
      { key: "close", kind: "settleAll" },
    ],
  },
];
