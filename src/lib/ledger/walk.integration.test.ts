import fc from "fast-check";
import { beforeAll, describe, expect, it } from "vitest";
import type { E2eeActor } from "@/test/e2ee-actor";
import { projectBalances } from "@/lib/ledger/model";
import { factsAfter, planEpisode } from "@/lib/ledger/walk";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { createAcceptedGroupBySql } from "@/test/e2ee-actor-fixtures";
import { createE2eeActor, createTestUsers, resetRateLimit, type TestUser } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { propertyConfig } from "@/test/property";
import { EncryptedWalkRun, ledgerActionId } from "@/test/walk-driver";

const MEMBER_COUNT = 4;
const STEPS = 10;

/**
 * The journeys the bots take in production are planned by the same generator
 * this test drives against a local database. A red ambient run reports its
 * seed; putting that seed here replays the exact journey with a debugger
 * attached and no production writes.
 */
describe.skipIf(!isIntegrationTestReady)("planned journeys against the database", () => {
  let users: TestUser[];
  let actors: E2eeActor[];

  beforeAll(async () => {
    users = await createTestUsers(MEMBER_COUNT);
    actors = await Promise.all(users.map(createE2eeActor));
  });

  async function runSeed(seed: number): Promise<void> {
    const plan = planEpisode({ seed, memberCount: MEMBER_COUNT, steps: STEPS });
    await Promise.all(actors.map(({ userId }) => resetRateLimit("account_keys.read", userId)));
    const memberIds = actors.map(({ userId }) => userId);
    const groupId = await createAcceptedGroupBySql(users[0], users.slice(1), `Journey ${seed}`);

    const run = new EncryptedWalkRun({
      groupId,
      memberIds,
      actorFor: (member) => actors[member],
      uuidFor: (key) => ledgerActionId(groupId, `${seed}:${key}`),
      occurredOn: "2026-01-01",
    });

    for (const [index, action] of plan.actions.entries()) {
      try {
        await run.apply(action);
        await expectActorsAgree(actors, groupId, factsAfter(plan, index + 1, memberIds));
      } catch (cause) {
        throw new Error(`seed ${seed} diverged after ${action.kind} ${action.key}`, { cause });
      }
    }

    // A journey that ends owing nothing is what lets a group be reused.
    for (const actor of actors) expect(actor.projection(groupId).balances).toEqual([]);
    expect(projectBalances(factsAfter(plan, plan.actions.length, memberIds))).toEqual([]);
  }

  it("agrees with the model after every action of a planned journey", async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 2 ** 31 - 1 }), async (seed) => {
        await runSeed(seed);
      }),
      propertyConfig(12),
    );
  }, 600_000);
});
