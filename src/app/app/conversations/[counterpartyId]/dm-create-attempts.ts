import { create, type StoreApi, type UseBoundStore } from "zustand";
import type { QuickSplitForm } from "@/components/chat/quick-split-sheet";
import type { ChatExpenseResult } from "@/lib/chat-expense-parser";
import {
  attemptIdFor,
  attemptScope,
  endsAttempt,
  forgetAttemptId,
  releaseAttemptId,
  type AttemptKind,
} from "@/lib/sync/attempt-ids";
import { onAuthGenerationChange } from "@/lib/sync/client";
import type { CreateAttempt } from "@/lib/sync/create-attempt";
import { isUnknownOutcome, LedgerError, ledgerErrorMessage } from "@/lib/sync/errors";
import type { ExpenseHeader, ExpensePayload, MutationAck } from "@/types/ledger";

export type DmExpenseSend = { groupId: string; header: ExpenseHeader; payload: ExpensePayload };

export type DmAttempt = CreateAttempt<DmExpenseSend> & { sent: DmExpenseSend };

export type DmAttemptEntry<V> =
  | { state: "sending"; attempt: DmAttempt; view: V }
  | { state: "unknown"; attempt: DmAttempt; view: V }
  | { state: "saved" }
  | { state: "refused"; message: string };

type DmAttemptState<V> = { entries: Record<string, DmAttemptEntry<V> | undefined> };

export type DmAttemptStore<V> = UseBoundStore<StoreApi<DmAttemptState<V>>>;

export type DmBuild = { sent: DmExpenseSend } | { error: string } | { redirect: string };

export type DmAttemptOutcome =
  | { kind: "saved"; expenseId: string }
  | { kind: "refused"; message: string }
  | { kind: "redirect"; url: string }
  | { kind: "unresolved" };

export type DmCreateStatus = "idle" | "confirming" | "unknown" | "confirmed" | "error";

export function dmAttemptScope(authorId: string, groupId: string): string {
  return attemptScope(authorId, groupId);
}

const DM_ATTEMPT_KINDS: readonly AttemptKind[] = ["dm-charge", "dm-split", "dm-draft"];

export function releaseDmAttemptIds(scope: string): void {
  for (const kind of DM_ATTEMPT_KINDS) releaseAttemptId(kind, scope);
}

/** The bill as it is sent, minus the day: the same bill redone after midnight is still the same bill. */
function sameBillInput(sent: DmExpenseSend): string {
  return JSON.stringify({ ...sent, header: { ...sent.header, occurredOn: "" } });
}

function writeEntry<V>(store: DmAttemptStore<V>, scope: string, entry?: DmAttemptEntry<V>): void {
  store.setState((state) => ({ entries: { ...state.entries, [scope]: entry } }));
}

function createDmAttemptStore<V>(): DmAttemptStore<V> {
  const store = create<DmAttemptState<V>>()(() => ({ entries: {} }));
  onAuthGenerationChange(() => {
    store.setState((state) => {
      const entries = { ...state.entries };
      for (const [scope, entry] of Object.entries(entries)) {
        if (entry?.state === "sending") entries[scope] = { ...entry, state: "unknown" };
      }
      return { entries };
    });
  });
  return store;
}

export const chargeAttempts = createDmAttemptStore<ChatExpenseResult>();
export const splitAttempts = createDmAttemptStore<QuickSplitForm>();
export const draftAttempts = createDmAttemptStore<ChatExpenseResult>();

export function useDmAttempt<V>(
  store: DmAttemptStore<V>,
  scope: string | null,
): DmAttemptEntry<V> | undefined {
  return store((state) => (scope === null ? undefined : state.entries[scope]));
}

export function dmCreateStatus<V>(entry: DmAttemptEntry<V> | undefined): DmCreateStatus {
  if (entry === undefined) return "idle";
  if (entry.state === "sending") return "confirming";
  if (entry.state === "unknown") return "unknown";
  if (entry.state === "saved") return "confirmed";
  return "error";
}

export function dmPendingView<V>(
  entry: DmAttemptEntry<V> | undefined,
): { view: V; status: "confirming" | "unknown" } | null {
  if (entry?.state === "sending") return { view: entry.view, status: "confirming" };
  if (entry?.state === "unknown") return { view: entry.view, status: "unknown" };
  return null;
}

export function clearSettledDmAttempt<V>(store: DmAttemptStore<V>, scope: string | null): void {
  if (scope === null) return;
  const state = store.getState().entries[scope]?.state;
  if (state === "saved" || state === "refused") writeEntry(store, scope, undefined);
}

const DM_WRITE_DEADLINE_MS = 25_000;

export async function confirmDmAttempt<V>({
  store,
  kind,
  scope,
  view,
  build,
  send,
}: {
  store: DmAttemptStore<V>;
  kind: AttemptKind;
  scope: string;
  view: V;
  build: () => DmBuild;
  send: (input: DmExpenseSend & { clientId: string }) => Promise<MutationAck>;
}): Promise<DmAttemptOutcome> {
  const current = store.getState().entries[scope];
  if (current?.state === "sending") return { kind: "unresolved" };

  let attempt: DmAttempt;
  let pendingView: V;
  if (current?.state === "unknown") {
    attempt = current.attempt;
    pendingView = current.view;
  } else {
    const built = build();
    if ("redirect" in built) return { kind: "redirect", url: built.redirect };
    if ("error" in built) {
      writeEntry(store, scope, { state: "refused", message: built.error });
      return { kind: "refused", message: built.error };
    }
    attempt = { clientId: attemptIdFor(kind, scope, sameBillInput(built.sent)), sent: built.sent };
    pendingView = view;
  }

  const pending: DmAttemptEntry<V> = { state: "sending", attempt, view: pendingView };
  writeEntry(store, scope, pending);
  // Compare identity: every later write replaces the entry object.
  const isCurrent = () => store.getState().entries[scope] === pending;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Unknown, not refused: a refusal would mint a new client id and duplicate a late landing.
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new LedgerError("write_unconfirmed")), DM_WRITE_DEADLINE_MS);
  });
  try {
    const ack = await Promise.race([
      send({ ...attempt.sent, clientId: attempt.clientId }),
      deadline,
    ]);
    forgetAttemptId(kind, scope, attempt.clientId);
    if (!isCurrent()) return { kind: "unresolved" };
    writeEntry(store, scope, { state: "saved" });
    return { kind: "saved", expenseId: ack.expenseId ?? "" };
  } catch (error) {
    if (endsAttempt(error)) forgetAttemptId(kind, scope, attempt.clientId);
    if (!isCurrent()) return { kind: "unresolved" };
    if (isUnknownOutcome(error)) {
      writeEntry(store, scope, { state: "unknown", attempt, view: pendingView });
      return { kind: "unresolved" };
    }
    const message = ledgerErrorMessage(error);
    writeEntry(store, scope, { state: "refused", message });
    return { kind: "refused", message };
  } finally {
    clearTimeout(timer);
  }
}
