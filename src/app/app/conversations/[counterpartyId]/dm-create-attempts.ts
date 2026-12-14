import type { QuickSplitForm } from "@/components/chat/quick-split-sheet";
import type { ChatExpenseResult } from "@/lib/chat-expense-parser";
import type { GroupLedgerState } from "@/lib/ledger/facts/fold";
import { attemptToSend, freshCreateAttempt } from "@/lib/sync/create-attempt";
import {
  createFrozenStore,
  sendFrozenAttempt,
  setFrozenEntry,
  type FrozenAttempt,
  type FrozenEntry,
  type FrozenLanding,
  type FrozenStore,
} from "@/lib/sync/frozen-attempts";
import type { ExpenseHeader, ExpensePayload, MutationAck } from "@/types/ledger";

export type DmExpenseSend = { groupId: string; header: ExpenseHeader; payload: ExpensePayload };

export type DmBuild = { sent: DmExpenseSend } | { error: string } | { redirect: string };

export type DmAttemptOutcome =
  | { kind: "saved"; expenseId: string }
  | { kind: "refused"; message: string }
  | { kind: "redirect"; url: string }
  | { kind: "unresolved" };

export type DmCreateStatus = "idle" | "confirming" | "unknown" | "confirmed" | "error";

function expenseLanding(ledger: GroupLedgerState, clientId: string): FrozenLanding {
  const creation = ledger.expenses.get(clientId)?.versions.find((version) => version.versionNo === 1);
  if (creation === undefined) return "absent";
  return creation.reason === null ? "valid" : "rejected";
}

export const chargeAttempts = createFrozenStore<DmExpenseSend, ChatExpenseResult>("dm-charge", expenseLanding);
export const splitAttempts = createFrozenStore<DmExpenseSend, QuickSplitForm>("dm-split", expenseLanding);
export const draftAttempts = createFrozenStore<DmExpenseSend, ChatExpenseResult>("dm-draft", expenseLanding);

export function dmCreateStatus<V>(entry: FrozenEntry<DmExpenseSend, V> | undefined): DmCreateStatus {
  if (entry === undefined) return "idle";
  if (entry.state === "sending") return "confirming";
  if (entry.state === "unknown") return "unknown";
  if (entry.state === "saved") return "confirmed";
  return "error";
}

export function dmPendingView<V>(
  entry: FrozenEntry<DmExpenseSend, V> | undefined,
): { view: V; status: "confirming" | "unknown" } | null {
  if (entry?.state === "sending") return { view: entry.view, status: "confirming" };
  if (entry?.state === "unknown") return { view: entry.view, status: "unknown" };
  return null;
}

function sameInput<V>(left: V, right: V): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

export async function confirmDmAttempt<V>({
  store,
  scope,
  view,
  build,
  send,
}: {
  store: FrozenStore<DmExpenseSend, V>;
  scope: string;
  view: V;
  build: () => DmBuild;
  send: (input: DmExpenseSend & { clientId: string }) => Promise<MutationAck>;
}): Promise<DmAttemptOutcome> {
  const current = store.getState().entries[scope];
  if (current?.state === "sending" || current?.state === "saved") return { kind: "unresolved" };

  let attempt: FrozenAttempt<DmExpenseSend>;
  if (current?.state === "unknown" && sameInput(current.view, view)) {
    attempt = current.attempt;
  } else {
    const built = build();
    if ("redirect" in built) return { kind: "redirect", url: built.redirect };
    if ("error" in built) {
      setFrozenEntry(store, scope, { state: "refused", message: built.error });
      return { kind: "refused", message: built.error };
    }
    attempt = attemptToSend(freshCreateAttempt<DmExpenseSend>(), built.sent);
  }

  const outcome = await sendFrozenAttempt({
    store,
    scope,
    attempt,
    view,
    send: (frozen) => send({ ...frozen.sent, clientId: frozen.clientId }),
  });
  if (outcome.kind === "saved") return { kind: "saved", expenseId: outcome.ack.expenseId ?? "" };
  if (outcome.kind === "refused") return { kind: "refused", message: outcome.message };
  return { kind: "unresolved" };
}
