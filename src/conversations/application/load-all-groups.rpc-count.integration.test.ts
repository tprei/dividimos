import "fake-indexeddb/auto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@/account/application/connect-contexts";
import { fromBase64Url } from "@/shared/kernel/bytes";
import { loadAccount, saveAccountBundle } from "@/keys/infrastructure/key-storage";
import { wipeKeystore } from "@/keys/infrastructure/key-database";
import type { ValidationResult } from "@/shared/kernel/result";
import { startUpWhenVisible } from "@/account/application/start-up";
import { wipeLedgerCache } from "@/ledger/infrastructure/ledger-cache";
import { openLedgerBootstrap } from "@/groups/application/open-group-metadata";
import type { AppendNewExpenseInput } from "@/ledger/application/write-inputs";
import { watchConversationList } from "@/conversations/application/live-chat";
import { invalidateReadAttempts } from "@/store/read-status";
import { readSealedBootstrap } from "@/groups/infrastructure/group-rpc";
import { useAppStore } from "@/store/app-store";
import { useKeyStore } from "@/keys/application/keys-store";
import type { E2eeActor } from "@/test/e2ee-actor";
import { createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import {
  createE2eeActor,
  createTestChatActor,
  createTestUsers,
  equalSplitPayload,
  type TestUser,
} from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import type { Database } from "@/shared/backend/database";
import type { ExpensePayload } from "@/ledger/domain/expense-record";
import type { WireIssue } from "@/shared/kernel/wire";
import { startNewSession } from "@/shared/backend/session";

type FunctionName = keyof Database["public"]["Functions"];

const browser = vi.hoisted(
  (): {
    client: SupabaseClient<Database> | null;
    calls: string[];
    portfolioResponses: unknown[];
  } => ({ client: null, calls: [], portfolioResponses: [] }),
);

vi.mock("@/shared/backend/rpc", async () => {
  // Vitest runs the mock factory before this file's static imports are bound.
  const { actorRpcValue: rpcValue, actorRpcVoid } = await import("@/test/e2ee-actor-rpc");
  const signedIn = (): SupabaseClient<Database> => {
    if (browser.client === null) throw new Error("the browser has no session");
    return browser.client;
  };
  return {
    getSupabase: signedIn,
    rpc: async <T>(name: FunctionName, args: unknown, decode: (raw: unknown) => ValidationResult<T, WireIssue>) => {
      const response = await signedIn().rpc(name, args as never);
      if (name === "get_ledger_portfolio_since") browser.portfolioResponses.push(response.data);
      return rpcValue(response, decode);
    },
    rpcVoid: async (name: FunctionName, args: unknown) => actorRpcVoid(await signedIn().rpc(name, args as never)),
  };
});

function counted(client: SupabaseClient<Database>): SupabaseClient<Database> {
  return new Proxy(client, {
    get(target, property) {
      if (property === "rpc") {
        return (name: FunctionName, args: unknown) => {
          browser.calls.push(name);
          return target.rpc(name, args as never);
        };
      }
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

const DAY = "2026-11-20";
const PER_GROUP = [
  "get_group_ledger_metadata",
  "get_ledger_since",
  "get_ledger_conversation",
  "list_open_assignment_rooms",
  "get_expense_content_versions",
];

async function signIn(actor: E2eeActor): Promise<void> {
  browser.client = counted(actor.client);
  useKeyStore.getState().setStatus("needs_unlock");
  const { me, groups } = await openLedgerBootstrap(await readSealedBootstrap());
  useAppStore.setState({ me });
  useAppStore.getState().applyLedgerMetadata(groups);
}

const unlockedOwnerIds = new Set<string>();

async function unlock(actor: E2eeActor): Promise<void> {
  const { generation, bundle } = actor.bundle();
  await saveAccountBundle({ userId: actor.userId, generation, bundle: fromBase64Url(bundle) });
  unlockedOwnerIds.add(actor.userId);
  useKeyStore.getState().setAccount(await loadAccount(actor.userId));
}

function bill(input: { groupId: string; title: string; payload: ExpensePayload }): AppendNewExpenseInput {
  const totalCents = input.payload.shares.reduce((sum, cents) => sum + cents, 0);
  return {
    groupId: input.groupId,
    expenseId: crypto.randomUUID(),
    clientId: crypto.randomUUID(),
    assignmentRoomId: null,
    receiptAccessKey: null,
    payload: input.payload,
    header: {
      title: input.title,
      occurredOn: DAY,
      expenseType: "single_amount",
      merchantName: null,
      totalCents,
      serviceFeeBasisPoints: 0,
      fixedFeeCents: 0,
      discountCents: 0,
    },
  };
}

async function resetSession(): Promise<void> {
  startNewSession();
  browser.client = null;
  browser.calls = [];
  browser.portfolioResponses = [];
  invalidateReadAttempts();
  useAppStore.getState().reset();
  useKeyStore.getState().reset();
  const ownerIds = [...unlockedOwnerIds];
  await Promise.all([...ownerIds.map((ownerId) => wipeKeystore(ownerId)), wipeLedgerCache()]);
  unlockedOwnerIds.clear();
}

async function postMessage(user: TestUser, groupId: string, text: string): Promise<void> {
  const { client, chat } = await createTestChatActor(user);
  const sealed = await chat.seal({ groupId, text });
  const { error } = await client.rpc("send_message", sealed.args);
  if (error !== null) throw new Error(error.message);
}

async function settle(): Promise<void> {
  let previous = -1;
  let quietChecks = 0;
  await vi.waitFor(
    () => {
      const current = browser.calls.length;
      quietChecks = current === previous ? quietChecks + 1 : 0;
      previous = current;
      if (quietChecks < 2) throw new Error("still calling");
    },
    { interval: 1000, timeout: 120_000 },
  );
}

function tally(names: readonly string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const name of names) counts[name] = (counts[name] ?? 0) + 1;
  return { total: names.length, ...counts };
}

beforeEach(resetSession);
afterEach(async () => {
  vi.unstubAllGlobals();
  await resetSession();
});

describe.skipIf(!isIntegrationTestReady)("conversations RPC counts", () => {
  it("uses one batch and no per-group reads across opens and focus", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const anaActor = await createE2eeActor(ana);
    const groupIds: string[] = [];
    const people = [ana.id, bruno.id, carla.id];
    for (let index = 0; index < 3; index += 1) {
      const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno, carla], name: `Viagem ${index + 1}` });
      groupIds.push(groupId);
      await Promise.all([
        anaActor.createExpense(
          bill({ groupId, title: `Jantar ${index + 1}`, payload: equalSplitPayload(people, 3000) }),
        ),
        postMessage(ana, groupId, `oi ${index + 1}`),
      ]);
    }

    await signIn(anaActor);
    await unlock(anaActor);
    const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
    vi.stubGlobal("document", doc);

    browser.calls = [];
    const stop = watchConversationList(groupIds);
    let coldOpen: Record<string, number>;
    let unchangedFocus: Record<string, number>;
    try {
      await settle();
      coldOpen = tally(browser.calls);
      for (const id of groupIds) expect(useAppStore.getState().ledgerRead[id]?.kind).toBe("ready");

      browser.calls = [];
      doc.dispatchEvent(new Event("visibilitychange"));
      await settle();
      unchangedFocus = tally(browser.calls);
    } finally {
      stop();
    }

    browser.calls = [];
    const stopWarm = watchConversationList(groupIds);
    try {
      await settle();
      const warmOpen = tally(browser.calls);

      browser.calls = [];
      browser.portfolioResponses = [];
      useAppStore.getState().applyLedgerBootstrap(await openLedgerBootstrap(await readSealedBootstrap()));
      doc.dispatchEvent(new Event("visibilitychange"));
      await settle();
      const focusAfterBootstrap = tally(browser.calls);
      const unchangedGroups = expect.arrayContaining(
        groupIds.map((groupId) =>
          expect.objectContaining({
            groupId,
            metadata: null,
            ledger: null,
            contents: null,
          }),
        ),
      );
      expect(browser.portfolioResponses).toEqual([{ groups: unchangedGroups }]);

      browser.calls = [];
      browser.portfolioResponses = [];
      useAppStore.setState({ lastBootstrapAt: new Date(Date.now() - 61_000).toISOString() });
      const onBootstrapError = vi.fn();
      const stopBootstrap = startUpWhenVisible(onBootstrapError);
      let staleFocus: Record<string, number>;
      try {
        doc.dispatchEvent(new Event("visibilitychange"));
        await vi.waitFor(() => expect(useAppStore.getState().bootstrapStatus).toBe("ready"));
        await settle();
        staleFocus = tally(browser.calls);
      } finally {
        stopBootstrap();
      }
      expect(onBootstrapError).not.toHaveBeenCalled();
      expect(staleFocus.bootstrap_ledger).toBe(1);
      expect(browser.portfolioResponses).toEqual([{ groups: unchangedGroups }]);
      expect(staleFocus.get_ledger_portfolio_since).toBe(1);
      expect(staleFocus.total).toBeLessThan(8);

      const [chatGroup, expenseGroup] = groupIds;
      const brunoActor = await createE2eeActor(bruno);
      const expense = bill({ groupId: expenseGroup, title: "Café", payload: equalSplitPayload(people, 1200) });
      await Promise.all([postMessage(bruno, chatGroup, "Cheguei!"), brunoActor.createExpense(expense)]);

      browser.calls = [];
      doc.dispatchEvent(new Event("visibilitychange"));
      await settle();
      const changedFocus = tally(browser.calls);
      console.info("Conversations RPC counts", {
        coldOpen,
        unchangedFocus,
        warmOpen,
        focusAfterBootstrap,
        staleFocus,
        changedFocus,
      });

      expect(coldOpen.get_ledger_portfolio_since).toBe(1);
      expect(coldOpen.total).toBeLessThanOrEqual(5);
      expect(unchangedFocus).toEqual({ total: 1, get_ledger_portfolio_since: 1 });
      expect(warmOpen).toEqual({ total: 1, get_ledger_portfolio_since: 1 });
      expect(focusAfterBootstrap).toEqual({ total: 2, bootstrap_ledger: 1, get_ledger_portfolio_since: 1 });
      expect(changedFocus.get_ledger_portfolio_since).toBe(1);
      expect(changedFocus.total).toBeLessThanOrEqual(2);
      for (const name of PER_GROUP) {
        expect(coldOpen[name] ?? 0, name).toBe(0);
        expect(changedFocus[name] ?? 0, name).toBe(0);
        expect(staleFocus[name] ?? 0, name).toBe(0);
      }
      const { groups } = useAppStore.getState();
      expect(groups[chatGroup].lastMessage?.content).toBe("Cheguei!");
      expect(groups[expenseGroup].recentExpenses.some(({ id }) => id === expense.expenseId)).toBe(true);
    } finally {
      stopWarm();
    }
  });
});
