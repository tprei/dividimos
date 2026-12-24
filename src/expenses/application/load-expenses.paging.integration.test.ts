import "fake-indexeddb/auto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import "@/account/application/connect-contexts";
import { fromBase64Url } from "@/shared/kernel/bytes";
import { loadAccount, saveAccountBundle, wipeKeystore } from "@/keys/infrastructure/key-storage";
import type { ValidationResult } from "@/shared/kernel/result";
import { loadMyExpenses } from "@/expenses/application/load-expenses";
import { openLedgerBootstrap } from "@/groups/application/open-group-metadata";
import { syncVisibleLedgers } from "@/conversations/application/load-all-groups";
import { readSealedBootstrap } from "@/groups/infrastructure/group-rpc";
import { wipeLedgerCache } from "@/ledger/infrastructure/ledger-cache";
import { invalidateReadAttempts } from "@/store/read-status";
import { useAppStore } from "@/store/app-store";
import { useKeyStore } from "@/keys/application/keys-store";
import type { E2eeActor } from "@/test/e2ee-actor";
import { createKeyedGroup, lunchExpense } from "@/test/e2ee-actor-fixtures";
import { createE2eeActor, createTestUsers, withPg } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import type { Database } from "@/shared/backend/database";
import type { WireIssue } from "@/shared/kernel/wire";

type FunctionName = keyof Database["public"]["Functions"];

const PERSONAL_PAGE_SIZE = 50;

const browser = vi.hoisted((): { client: SupabaseClient<Database> | null; auth: number } => ({ client: null, auth: 0 }));

vi.mock("@/shared/backend/session", () => ({
  getAuthGeneration: () => browser.auth,
  onAuthGenerationChange: () => () => undefined,
}));

vi.mock("@/shared/backend/rpc", async () => {
  const { actorRpcValue: rpcValue, actorRpcVoid } = await import("@/test/e2ee-actor-rpc");
  const signedIn = (): SupabaseClient<Database> => {
    if (browser.client === null) throw new Error("the browser has no session");
    return browser.client;
  };
  return {
    getSupabase: signedIn,
    rpc: async <T, Fn extends FunctionName>(
      name: Fn,
      args: Database["public"]["Functions"][Fn]["Args"],
      decode: (raw: unknown) => ValidationResult<T, WireIssue>,
    ) => rpcValue(await signedIn().rpc(name, args), decode),
    rpcVoid: async <Fn extends FunctionName>(name: Fn, args: Database["public"]["Functions"][Fn]["Args"]) =>
      actorRpcVoid(await signedIn().rpc(name, args)),
  };
});

async function signIn(actor: E2eeActor): Promise<void> {
  browser.client = actor.client;
  const { me, groups } = await openLedgerBootstrap(await readSealedBootstrap());
  useAppStore.setState({ me });
  useAppStore.getState().applyLedgerMetadata(groups);
}

const unlockedOwnerIds = new Set<string>();

async function unlock(actor: E2eeActor): Promise<void> {
  unlockedOwnerIds.add(actor.userId);
  const { generation, bundle } = actor.bundle();
  await saveAccountBundle({ userId: actor.userId, generation, bundle: fromBase64Url(bundle) });
  useKeyStore.getState().setAccount(await loadAccount(actor.userId));
}

async function resetSession(): Promise<void> {
  browser.auth += 1;
  browser.client = null;
  invalidateReadAttempts();
  useAppStore.getState().reset();
  useKeyStore.getState().reset();
  const ownerIds = [...unlockedOwnerIds];
  unlockedOwnerIds.clear();
  await Promise.all([...ownerIds.map((ownerId) => wipeKeystore(ownerId)), wipeLedgerCache()]);
}

beforeEach(resetSession);

describe.skipIf(!isIntegrationTestReady)("encrypted my-expenses paging", () => {
  it("pages a viewer's bills across two groups newest first, each bill once", async () => {
    const users = await createTestUsers(3);
    const [ana, bruno, carla] = users;
    const groupA = await createKeyedGroup({ owner: ana, accepted: [bruno, carla] });
    const groupB = await createKeyedGroup({ owner: bruno, accepted: [ana, carla] });
    const [anaActor, brunoActor, carlaActor] = await Promise.all(users.map(createE2eeActor));
    const involved: string[] = [];
    let hiddenId = "";
    for (let i = 0; i < PERSONAL_PAGE_SIZE + 1; i += 1) {
      if (i % 2 === 0) {
        const bill = lunchExpense(groupA, [ana.id, bruno.id]);
        await anaActor.createExpense(bill);
        involved.push(bill.expenseId);
      } else {
        const bill = lunchExpense(groupB, [bruno.id, ana.id]);
        await brunoActor.createExpense(bill);
        involved.push(bill.expenseId);
      }
      if (i === 25) {
        const hidden = lunchExpense(groupA, [carla.id, bruno.id]);
        await carlaActor.createExpense(hidden);
        hiddenId = hidden.expenseId;
      }
    }
    // Server DEFAULT now() reads wall-clock time, which can step backwards between RPCs.
    const newestFirst = await withPg(async (db) =>
      (
        await db.query<{ id: string }>(
          "select id::text as id from public.ledger_expenses where id = any($1::uuid[]) order by created_at desc, id desc",
          [involved],
        )
      ).rows.map((row) => row.id),
    );

    await signIn(anaActor);
    await unlock(anaActor);
    await syncVisibleLedgers(null);

    await loadMyExpenses();
    const firstPage = useAppStore.getState().myExpenses;
    expect(firstPage).toMatchObject({ complete: false, total: PERSONAL_PAGE_SIZE + 1 });
    expect(firstPage.ids).toEqual(newestFirst.slice(0, PERSONAL_PAGE_SIZE));
    if (firstPage.cursor === null) throw new Error("the first page left no cursor");
    expect(firstPage.cursor).toMatchObject({ id: newestFirst[PERSONAL_PAGE_SIZE - 1] });

    await loadMyExpenses(firstPage.cursor);
    const lastPage = useAppStore.getState().myExpenses;
    expect(lastPage).toMatchObject({ cursor: null, complete: true, total: PERSONAL_PAGE_SIZE + 1 });
    expect(lastPage.ids).toEqual(newestFirst);
    expect(new Set(lastPage.ids).size).toBe(lastPage.ids.length);
    expect(lastPage.ids).not.toContain(hiddenId);
  }, 180_000);
});
