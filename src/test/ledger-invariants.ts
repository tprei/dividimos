import { expect } from "vitest";

import type { LedgerFact } from "@/test/ledger-model";
import { transfersFromBalances } from "@/ledger/domain/transfers";

import type { E2eeActor } from "./e2ee-actor";
import { compareToModel } from "./walk-driver";

export async function assertLedgerInvariants(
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
  for (const expense of state.expenses.values()) {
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
    if (expense.current.lifecycle === "deleted") continue;
    const people = money.participants.map((person) =>
      person.kind === "user" ? person.userId : (state.guestClaims.get(person.guestId) ?? person.guestId),
    );
    expect(new Set(people).size).toBe(people.length);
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
  for (const guestId of state.guestClaims.keys()) expect(state.guestLabels.has(guestId)).toBe(true);

  const { balances, pairwiseEdges } = projection;
  expect(balances.reduce((sum, row) => sum + row.netCents, 0)).toBe(0);
  const nets = new Map<string, number>();
  for (const row of balances) {
    expect(Number.isSafeInteger(row.netCents) && row.netCents !== 0).toBe(true);
    if (row.kind === "guest") expect(row.netCents).toBeLessThan(0);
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
