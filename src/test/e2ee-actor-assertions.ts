import { expect } from "vitest";
import { projectBalances, projectPairwiseEdges, type LedgerFact } from "@/test/ledger-model";
import type { E2eeActor } from "./e2ee-actor";
import type { ActorProjection } from "./e2ee-actor-projection";

export type ModelProjection = Pick<ActorProjection, "balances" | "pairwiseEdges">;

export async function expectActorsAgree(
  actors: readonly E2eeActor[],
  groupId: string,
  expected?: ModelProjection | readonly LedgerFact[],
): Promise<ActorProjection> {
  const [first, ...peers] = actors;
  if (!first) throw new Error("Expected at least one actor");
  await Promise.all(actors.map((actor) => actor.sync(groupId)));
  const projection = first.projection(groupId);
  const json = JSON.stringify(projection);
  for (const peer of peers) expect(JSON.stringify(peer.projection(groupId)), peer.userId).toBe(json);
  if (expected !== undefined) {
    const model =
      "balances" in expected
        ? expected
        : { balances: projectBalances(expected), pairwiseEdges: projectPairwiseEdges(expected) };
    expect(projection.balances).toEqual(model.balances);
    expect(projection.pairwiseEdges).toEqual(model.pairwiseEdges);
  }
  return projection;
}

export function netsOf({ balances }: Pick<ActorProjection, "balances">): Map<string, number> {
  return new Map(balances.map(({ participantId, netCents }) => [participantId, netCents]));
}

export function fulfilled<T>(outcome: PromiseSettledResult<T>): T {
  if (outcome.status === "rejected") throw outcome.reason;
  return outcome.value;
}
