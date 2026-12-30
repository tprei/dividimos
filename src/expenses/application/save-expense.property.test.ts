import {
  ME_ID,
  awaitProjectionRefreshes,
  bindServer,
  cleanupMutationRace,
  foldServer,
  headerFor,
  payloadFor,
  projectionRefresh,
  resetMutationRace,
  seedServer,
  setupMutationRaceKeys,
  startSession,
  uuid,
  type Server,
} from "@/test/encrypted-mutations-race-test-support";
import fc from "fast-check";
import { afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import { readGroup } from "@/groups/application/read-group";
import {
  createWriteSlot,
  newDeleteIntent,
  newEditIntent,
  newRestoreIntent,
  type DeleteIntent,
  type EditIntent,
  type RestoreIntent,
} from "@/ledger/application/write-intent";
import { balancesOf } from "@/ledger/domain/group-balances";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { propertyConfig } from "@/test/property";
import { deleteExpense, editExpense, restoreExpense } from "./save-expense";

/** A lost request never reaches the server. A lost answer does, so the change is stored and the phone sees an error. */
type Signal = "good" | "request lost" | "answer lost";
type Bill = { groupId: string; expenseId: string; server: Server };

const signal = fc.constantFrom<Signal>("good", "request lost", "answer lost");
const anotherPhone = fc.record({
  on: fc.constant("another phone" as const),
  change: fc.constantFrom("edit" as const, "delete" as const),
});

/** The nightly soak runs each of these 5,000 times, which takes longer than a test usually may. */
const SOAK = { timeout: 300_000 };

let runs = 0;

beforeAll(setupMutationRaceKeys);
beforeEach(resetMutationRace);
afterEach(cleanupMutationRace);

async function openBill(): Promise<Bill> {
  runs += 1;
  projectionRefresh.mockClear();
  const groupId = uuid(2, runs);
  const expenseId = uuid(3, runs);
  const server = await seedServer({ groupId, expenseId });
  await startSession(server);
  return { groupId, expenseId, server };
}

function storedBill({ expenseId, server }: Bill) {
  const stored = server.expenses.get(expenseId);
  if (stored === undefined) throw new Error("the server lost the bill");
  return stored;
}

function editTo({ groupId, expenseId }: Bill, totalCents: number, expectedVersionNo: number): EditIntent {
  return newEditIntent({
    groupId,
    expenseId,
    expectedVersionNo,
    header: headerFor(totalCents),
    payload: payloadFor(totalCents),
  });
}

/** Once the signal drops it stays gone until the next tap. */
function connect(server: Server, next: Signal): void {
  let gone = false;
  const dropsWhen = (lost: Signal) => (fn: string) => {
    if (fn === "append_expense_version" && next === lost) gone = true;
    if (gone) throw new RequestError("network");
  };
  bindServer(server, { actorId: ME_ID, onRpc: dropsWhen("request lost"), onAnswer: dropsWhen("answer lost") });
}

/** Returns what the person is told: "done", or the code of the error they see. */
async function tap(bill: Bill, next: Signal, press: () => Promise<unknown>): Promise<string> {
  connect(bill.server, next);
  const told = await press().then(
    () => "done",
    (error: unknown) => (error instanceof RequestError ? error.code : String(error)),
  );
  await awaitProjectionRefreshes();
  return told;
}

function fairAnswers(given: Signal): string[] {
  return given === "good" ? ["done"] : ["done", "network"];
}

/** A deleted bill can only be restored, so either change does that to it. */
async function changeOnAnotherPhone(bill: Bill, change: "edit" | "delete"): Promise<void> {
  const { status, currentVersionNo } = storedBill(bill);
  const told = await tap(bill, "good", () => {
    if (status === "deleted") return restoreExpense(newRestoreIntent(bill));
    return change === "edit"
      ? editExpense(editTo(bill, 40_000, currentVersionNo))
      : deleteExpense(newDeleteIntent(bill));
  });
  expect(told).toBe("done");
}

async function expectTheScreenToMatchTheServer(bill: Bill): Promise<void> {
  connect(bill.server, "good");
  await readGroup(bill.groupId);
  const { expenses, groups } = useAppStore.getState();
  const { status, currentVersionNo } = storedBill(bill);
  expect(expenses[bill.expenseId]).toMatchObject({ status, versionNo: currentVersionNo });
  expect(groups[bill.groupId]?.balances).toEqual(balancesOf(await foldServer(bill.server)));
}

it("deletes or restores a bill on a good signal, whatever was lost or changed before", SOAK, async () => {
  const thisPhone = fc.record({ on: fc.constant("this phone" as const), signal });

  await fc.assert(
    fc.asyncProperty(fc.array(fc.oneof(thisPhone, anotherPhone), { minLength: 2, maxLength: 5 }), async (steps) => {
      const bill = await openBill();
      const deleteButton = createWriteSlot<DeleteIntent>();
      const restoreButton = createWriteSlot<RestoreIntent>();

      for (const step of steps) {
        if (step.on === "another phone") {
          await changeOnAnotherPhone(bill, step.change);
          continue;
        }
        const shown = useAppStore.getState().expenses[bill.expenseId]?.status;
        const wanted = shown === "active" ? "deleted" : "active";
        const told = await tap(bill, step.signal, () =>
          wanted === "deleted"
            ? deleteButton.run("delete", () => newDeleteIntent(bill), deleteExpense)
            : restoreButton.run("restore", () => newRestoreIntent(bill), restoreExpense),
        );

        expect(fairAnswers(step.signal)).toContain(told);
        if (told === "done") expect(storedBill(bill).status).toBe(wanted);
      }

      await expectTheScreenToMatchTheServer(bill);
    }),
    propertyConfig(100),
  );
});

it("saves an edit on a good signal, but never over what another phone changed since it was opened", SOAK, async () => {
  const thisPhone = fc.record({
    on: fc.constant("this phone" as const),
    signal,
    totalCents: fc.constantFrom(20_000, 30_000),
  });

  await fc.assert(
    fc.asyncProperty(fc.array(fc.oneof(thisPhone, anotherPhone), { minLength: 2, maxLength: 5 }), async (steps) => {
      const bill = await openBill();
      const openedAt = storedBill(bill).currentVersionNo;
      const saveButton = createWriteSlot<EditIntent>();
      let changedElsewhere = false;

      for (const step of steps) {
        if (step.on === "another phone") {
          await changeOnAnotherPhone(bill, step.change);
          changedElsewhere = true;
          continue;
        }
        const before = storedBill(bill).currentVersionNo;
        const told = await tap(bill, step.signal, () =>
          saveButton.run(`${step.totalCents}`, () => editTo(bill, step.totalCents, openedAt), editExpense),
        );

        if (changedElsewhere) expect(storedBill(bill).currentVersionNo).toBe(before);
        else expect(fairAnswers(step.signal)).toContain(told);
        if (told !== "done") continue;

        // The save worked, so the edit screen closes.
        const versions = (await foldServer(bill.server)).expenses.get(bill.expenseId)?.versions ?? [];
        const saved = versions.slice(openedAt).map(({ money }) => money?.totalCents);
        expect(changedElsewhere ? saved : saved.slice(-1)).toContain(step.totalCents);
        break;
      }

      await expectTheScreenToMatchTheServer(bill);
    }),
    propertyConfig(100),
  );
});
