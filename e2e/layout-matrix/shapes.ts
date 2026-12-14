import type { SeedHelper, SeededExpense, SeededGroup, SeededUser } from "../seed-helper";
import type { Receipt } from "./room";
import { matrixId } from "./ids";
import { SHAPE_PLANS, type ExpensePlan, type MessagePlan, type ShapePlan } from "./shape-plans";

export const SHAPE_IDS = [
  "typical",
  "long-names",
  "big-group",
  "max-amounts",
  "one-centavo",
  "many-expenses",
  "new-user",
  "empty-group",
] as const;

export type ShapeId = (typeof SHAPE_IDS)[number];

export interface ShapeWorld {
  shape: ShapeId;
  viewer: SeededUser;
  counterparty: SeededUser | null;
  group: SeededGroup | null;
  expense: SeededExpense | null;
  dm: boolean;
  receipt: Receipt | null;
  billTitle: string;
}

const OCCURRED_ON = "2024-03-15";

export async function buildWorld(shape: ShapeId, cellId: string, seed: SeedHelper): Promise<ShapeWorld> {
  const plan = SHAPE_PLANS[shape];
  const people = await Promise.all(
    plan.people.map((person) => seed.createUser({ ...person, id: matrixId("user", cellId, person.name) })),
  );
  const viewer = people[0];
  const counterparty = plan.counterparty === null ? null : people[plan.counterparty];
  const group = await createGroupFor(seed, plan, people);
  const expenses = group === null ? [] : await seedExpenses(seed, cellId, group, people, plan.expenses);
  if (group !== null) await postMessages(seed, group, people, plan.messages);
  if (counterparty !== null && plan.dm) {
    await seed.createDmGroup(viewer, counterparty);
  }
  return {
    shape,
    viewer,
    counterparty,
    group,
    expense: expenses.at(0) ?? null,
    dm: plan.dm && counterparty !== null,
    receipt: plan.receipt,
    billTitle: plan.billTitle,
  };
}

async function createGroupFor(
  seed: SeedHelper,
  plan: ShapePlan,
  people: readonly SeededUser[],
): Promise<SeededGroup | null> {
  if (plan.groupName === null) return null;
  return seed.createGroup(
    people[0].id,
    people.slice(1).map((person) => person.id),
    plan.groupName,
  );
}

async function seedExpenses(
  seed: SeedHelper,
  cellId: string,
  group: SeededGroup,
  people: readonly SeededUser[],
  plans: readonly ExpensePlan[],
): Promise<SeededExpense[]> {
  const created: SeededExpense[] = [];
  for (const [index, plan] of plans.entries()) {
    created.push(
      await seed.createExpense(group.id, people[plan.creator].id, group.memberIds, {
        title: plan.title,
        totalCents: plan.totalCents,
        occurredOn: OCCURRED_ON,
        id: matrixId("expense", cellId, String(index)),
      }),
    );
  }
  return created;
}

async function postMessages(
  seed: SeedHelper,
  group: SeededGroup,
  people: readonly SeededUser[],
  messages: readonly MessagePlan[],
): Promise<void> {
  for (const message of messages) {
    await seed.sendChatMessage(group.id, people[message.from].id, message.text);
  }
}
