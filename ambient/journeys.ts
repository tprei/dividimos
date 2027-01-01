import type { SeededUser } from "../e2e/seed-helper";
import { formatBRL } from "../src/shared/kernel/cents";
import { type EpisodePlan, factsAfter, planEpisode, type WalkAction } from "../src/test/ledger-walk";
import { WalkRun, ledgerActionId } from "../src/test/walk-driver";
import { archiveBotGroup, createBotGroup, verifyActors } from "./actors";
import { JOURNEY_GROUP_PREFIX, journeyCreator, type Troupe } from "./bots";
import { firstName, note } from "./diary";

export const JOURNEY_MEMBER_COUNT = 4;
export const JOURNEY_STEPS = 8;

export interface Journey {
  groupId: string;
  groupName: string;
  members: SeededUser[];
  plan: EpisodePlan;
}

export function journeyUuid(groupId: string, seed: number, key: string): string {
  return ledgerActionId(groupId, `journey:${seed}:${key}`);
}

export function seedForRun(
  env: Readonly<Record<string, string | undefined>> = process.env,
): number {
  const runId = Number(env.GITHUB_RUN_ID);
  const attempt = Number(env.GITHUB_RUN_ATTEMPT ?? 1);
  if (Number.isSafeInteger(runId) && runId > 0) {
    return ((runId % 2_000_000_000) + (Number.isSafeInteger(attempt) ? attempt : 1)) >>> 0 || 1;
  }
  return 1 + Math.floor(Math.random() * 2_000_000_000);
}

function describeAction(
  troupe: Troupe,
  journey: Journey,
  action: WalkAction,
): string | null {
  const who = (member: number) => firstName(troupe.bots, journey.members[member].id);
  switch (action.kind) {
    case "create":
      return `${who(action.actor)} paid ${formatBRL(action.plan.totalCents)} for "${action.plan.title}", split ${action.plan.participants.length} ways`;
    case "settle":
      return action.aboveDebt
        ? null
        : `${who(action.from)} settled ${formatBRL(action.amountCents)} with ${who(action.to)}`;
    case "void":
      return `${who(action.actor)} took back a payment that was already recorded`;
    case "delete":
      return `${who(action.actor)} deleted an expense the group had agreed on`;
    case "restore":
      return `${who(action.actor)} brought a deleted expense back`;
    case "edit":
      return null;
  }
}

export async function runJourney(
  troupe: Troupe,
  journey: Journey,
  diaryNotes = 2,
): Promise<number> {
  const memberIds = journey.members.map((member) => member.id);
  const actors = await Promise.all(memberIds.map(troupe.actorFor));
  const run = new WalkRun({
    groupId: journey.groupId,
    memberIds,
    actorFor: (member) => actors[member],
    uuidFor: (key) => journeyUuid(journey.groupId, journey.plan.seed, key),
    occurredOn: new Date().toISOString().slice(0, 10),
  });

  let notesLeft = diaryNotes;

  for (const [index, action] of journey.plan.actions.entries()) {
    await run.apply(action);

    const projection = await verifyActors({
      groupId: journey.groupId, actors, facts: factsAfter(journey.plan, index + 1, memberIds),
    });
    if (index === journey.plan.actions.length - 1 && projection.balances.length !== 0) {
      throw new Error(`journey seed ${journey.plan.seed} ended with open balances`);
    }

    const line = notesLeft > 0 ? describeAction(troupe, journey, action) : null;
    if (line) {
      note(line);
      notesLeft -= 1;
    }
  }

  await archiveBotGroup(actors[0], journey.groupId);
  note(
    `Journey ${journey.plan.seed} done in "${journey.groupName}": ` +
      `${journey.plan.actions.length} moves, everyone back to zero`,
  );

  return journey.plan.actions.length;
}

export async function startJourney(troupe: Troupe, seed: number): Promise<Journey> {
  const creator = journeyCreator(troupe.bots);
  const members = [creator, ...troupe.bots.filter((bot) => bot !== creator)].slice(0, JOURNEY_MEMBER_COUNT);
  const actors = await Promise.all(members.map((member) => troupe.actorFor(member.id)));
  const groupName = `${JOURNEY_GROUP_PREFIX} ${seed}`;
  const groupId = await createBotGroup({
    groupId: journeyUuid(creator.id, seed, "group"), name: groupName, actors,
  });
  await verifyActors({ groupId, actors, facts: [] });
  return { groupId, groupName, members, plan: planEpisode({ seed, memberCount: JOURNEY_MEMBER_COUNT, steps: JOURNEY_STEPS }) };
}
