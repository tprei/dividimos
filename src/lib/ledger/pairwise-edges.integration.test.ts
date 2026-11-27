import { beforeAll, describe, expect, it } from "vitest";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  authenticateAs,
  createE2eeActor,
  createExpense,
  createGroupWithMembers,
  createTestUsers,
  equalSplitPayload,
  type TestUser,
} from "@/test/integration-helpers";
import { transfersFromBalances } from "./transfers";
import type { BalanceRow, Transfer } from "@/types/ledger";
import type { GuestClaimPreview } from "@/lib/e2ee/claim-preview";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { prepareActorClaim } from "@/test/e2ee-actor-claim";
import {
  createKeyedGroup, expenseFact, lunchExpenseWithGuest, payment, paymentFact, splitExpense,
} from "@/test/e2ee-actor-fixtures";

interface SnapshotSlice {
  balances: BalanceRow[];
  pairwiseEdges: Transfer[];
}

function netFromEdges(edges: readonly Transfer[]): Record<string, number> {
  const nets: Record<string, number> = {};
  for (const edge of edges) {
    nets[edge.fromId] = (nets[edge.fromId] ?? 0) - edge.amountCents;
    nets[edge.toId] = (nets[edge.toId] ?? 0) + edge.amountCents;
  }
  return nets;
}

describe.skipIf(!isIntegrationTestReady)("group_pairwise_edges", () => {
  let a: TestUser;
  let b: TestUser;
  let c: TestUser;
  let groupId: string;

  beforeAll(async () => {
    [a, b, c] = await createTestUsers(3);
    groupId = await createGroupWithMembers(a, [b, c], "Pairwise");
    await createExpense(a, {
      groupId,
      title: "Jantar",
      totalCents: 9000,
      payload: equalSplitPayload([a.id, b.id, c.id], 9000),
    });
    await createExpense(b, {
      groupId,
      title: "Uber",
      totalCents: 3000,
      payload: equalSplitPayload([b.id, a.id], 3000),
    });
    await createExpense(c, {
      groupId,
      title: "Cinema",
      totalCents: 4000,
      payload: equalSplitPayload([c.id, a.id], 4000),
    });
  });

  async function readSlice(): Promise<SnapshotSlice> {
    const { data, error } = await authenticateAs(a).rpc("get_group" as never, {
      p_group_id: groupId,
    } as never);
    if (error) throw new Error(error.message);
    return data as SnapshotSlice;
  }

  it("nets every unordered pair per expense and reconciles to group balances", async () => {
    const { balances, pairwiseEdges } = await readSlice();
    const byPair = [...pairwiseEdges].sort((x, y) => x.fromId.localeCompare(y.fromId));
    expect(byPair).toEqual(
      [
        { fromKind: "user", fromId: b.id, toId: a.id, amountCents: 1500 },
        { fromKind: "user", fromId: c.id, toId: a.id, amountCents: 1000 },
      ].sort((x, y) => x.fromId.localeCompare(y.fromId)),
    );
    const nets = netFromEdges(pairwiseEdges);
    for (const row of balances) {
      expect(nets[row.participantId] ?? 0).toBe(row.netCents);
    }
    const netRows: BalanceRow[] = Object.entries(nets).map(([participantId, netCents]) => ({
      kind: "user",
      participantId,
      netCents,
    }));
    expect(transfersFromBalances(netRows)).toEqual(transfersFromBalances(balances));
  });

  it("applies confirmed settlements to the pair they touch and drops settled pairs", async () => {
    const before = await readSlice();
    const edge = before.pairwiseEdges.find((candidate) => candidate.toId === a.id);
    if (!edge) throw new Error("expected an edge into the actor");
    const { error } = await authenticateAs(a).rpc("record_settlement" as never, {
      p_operation_id: crypto.randomUUID(),
      p_group_id: groupId,
      p_from_user_id: edge.fromId,
      p_to_user_id: edge.toId,
      p_amount_cents: edge.amountCents,
    } as never);
    expect(error).toBeNull();

    const after = await readSlice();
    expect(
      after.pairwiseEdges.some(
        (candidate) =>
          (candidate.fromId === edge.fromId && candidate.toId === edge.toId) ||
          (candidate.fromId === edge.toId && candidate.toId === edge.fromId),
      ),
    ).toBe(false);
    const nets = netFromEdges(after.pairwiseEdges);
    for (const row of after.balances) {
      expect(nets[row.participantId] ?? 0).toBe(row.netCents);
    }
  });
});

describe.skipIf(!isIntegrationTestReady)("encrypted group pairwise edges", () => {
  it("nets each pair across expenses, then applies a payment to its pair", async () => {
    const [a, b, c] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: a, accepted: [b, c] });
    const [aActor, bActor, cActor] = await Promise.all([
      createE2eeActor(a),
      createE2eeActor(b),
      createE2eeActor(c),
    ]);
    const jantar = splitExpense(groupId, [a.id, b.id, c.id], [3000, 3000, 3000]);
    const uber = splitExpense(groupId, [b.id, a.id], [1500, 1500]);
    const cinema = splitExpense(groupId, [c.id, a.id], [2000, 2000]);
    await aActor.createExpense(jantar);
    await bActor.createExpense(uber);
    await cActor.createExpense(cinema);
    const expenses = [expenseFact(jantar), expenseFact(uber), expenseFact(cinema)];
    const before = await expectActorsAgree([aActor, bActor, cActor], groupId, expenses);
    expect(before.pairwiseEdges).toHaveLength(2);
    expect(before.pairwiseEdges).toEqual(
      expect.arrayContaining([
        { fromKind: "user", fromId: b.id, toId: a.id, amountCents: 1500 },
        { fromKind: "user", fromId: c.id, toId: a.id, amountCents: 1000 },
      ]),
    );
    const settlement = payment({ groupId, fromId: b.id, toUserId: a.id, amountCents: 1500 });
    await bActor.recordSettlement(settlement);
    const after = await expectActorsAgree([aActor, bActor, cActor], groupId, [...expenses, paymentFact(settlement)]);
    expect(after.pairwiseEdges).toEqual([{ fromKind: "user", fromId: c.id, toId: a.id, amountCents: 1000 }]);
  });

  it("moves a claimed guest's pair edge onto the claimer", async () => {
    const [a, b, c] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: a, accepted: [b, c] });
    const [aActor, bActor, cActor] = await Promise.all([
      createE2eeActor(a),
      createE2eeActor(b),
      createE2eeActor(c),
    ]);
    const guestId = crypto.randomUUID();
    const created = await aActor.createExpense(lunchExpenseWithGuest({ groupId, payerId: a.id, guestId }));
    const before = await expectActorsAgree([aActor, bActor, cActor], groupId);
    expect(before.pairwiseEdges).toEqual([{ fromKind: "guest", fromId: guestId, toId: a.id, amountCents: 800 }]);
    const preview: GuestClaimPreview = { v: 1, displayName: "Convidada", expenseTitle: "Almoço", shareCents: 800 };
    const credential = await (
      await prepareActorClaim(aActor, { groupId, guestId, versionNo: created.versionNo, epoch: 1, preview })
    ).send();
    await cActor.claimGuest(credential);
    const after = await expectActorsAgree([aActor, bActor, cActor], groupId);
    expect(after.pairwiseEdges).toEqual([{ fromKind: "user", fromId: c.id, toId: a.id, amountCents: 800 }]);
  });
});
