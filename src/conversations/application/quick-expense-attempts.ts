import { create, type StoreApi, type UseBoundStore } from "zustand";
import type { DmBuild, DmExpenseSend, QuickSplitForm } from "../domain/quick-expense";
import type { TypedExpense } from "@/expenses/domain/parsed-expense";
import {
  attemptIdFor,
  attemptScope,
  endsAttempt,
  forgetAttemptId,
  keepLateAttemptId,
  lateAttemptId,
  type AttemptKind,
} from "@/ledger/infrastructure/attempt-storage";
import type { PublishedGroupRead } from "@/groups/application/group-read-connections";
import { readGroup } from "@/groups/application/read-group";
import type { GroupLedgerState } from "@/ledger/domain/fold";
import { isExpenseRecorded } from "@/expenses/application/save-expense";
import { ALREADY_SAVED_MESSAGE } from "@/expenses/domain/expense-draft";
import { isUnknownOutcome, RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import type { MutationAck } from "@/ledger/domain/mutation-ack";
import { onSessionChange } from "@/shared/backend/session";

export type DmAttempt = {
  clientId: string;
  sent: DmExpenseSend;
  /** Another bill went out under this id before, so the one the server holds may not be this one. */
  takesOver: boolean;
};

export type DmAttemptEntry<V> =
  | { state: "sending"; attempt: DmAttempt; view: V }
  | { state: "unknown"; attempt: DmAttempt; view: V }
  | { state: "saved" }
  | { state: "refused"; message: string };

type DmAttemptState<V> = { entries: Record<string, DmAttemptEntry<V> | undefined> };

export type DmAttemptStore<V> = UseBoundStore<StoreApi<DmAttemptState<V>>>;

export type DmAttemptOutcome =
  /** `notice` asks to check a bill the server held before this one arrived, maybe with other values. */
  | { kind: "saved"; expenseId: string; notice?: string }
  | { kind: "refused"; message: string }
  | { kind: "redirect"; url: string }
  | { kind: "unresolved" };

export type DmCreateStatus = "idle" | "confirming" | "unknown" | "confirmed" | "error";

export function dmAttemptScope(authorId: string, groupId: string): string {
  return attemptScope(authorId, groupId);
}

/**
 * The bill as it is sent, minus the day: the same bill redone after midnight is still the same bill. The discount is
 * left out because these bills never have one, and an attempt stored before it existed must still match.
 */
function sameBillInput(sent: DmExpenseSend): string {
  return JSON.stringify({ ...sent, header: { ...sent.header, occurredOn: "", discountCents: undefined } });
}

function writeEntry<V>(store: DmAttemptStore<V>, scope: string, entry?: DmAttemptEntry<V>): void {
  store.setState((state) => ({ entries: { ...state.entries, [scope]: entry } }));
}

function createDmAttemptStore<V>(): DmAttemptStore<V> {
  const store = create<DmAttemptState<V>>()(() => ({ entries: {} }));
  onSessionChange(() => {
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

export const chargeAttempts = createDmAttemptStore<TypedExpense>();
export const splitAttempts = createDmAttemptStore<QuickSplitForm>();
export const draftAttempts = createDmAttemptStore<TypedExpense>();

/** A bill from a private chat was sent and its answer never came. Only this page still shows it. */
export function hasUnansweredQuickExpense(): boolean {
  return [chargeAttempts, splitAttempts, draftAttempts].some((store) =>
    Object.values(store.getState().entries).some((entry) => entry?.state === "unknown"),
  );
}

export function useDmAttempt<V>(store: DmAttemptStore<V>, scope: string | null): DmAttemptEntry<V> | undefined {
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

function endLanded<V>(store: DmAttemptStore<V>, kind: AttemptKind, ledger: GroupLedgerState): void {
  for (const [scope, entry] of Object.entries(store.getState().entries)) {
    if (entry?.state !== "unknown") continue;
    const { clientId, takesOver } = entry.attempt;
    // The one that landed may be the other bill, so this one waits for its retry, which says so.
    if (takesOver || !ledger.expenses.get(clientId)?.current) continue;
    forgetAttemptId(kind, scope, clientId);
    writeEntry(store, scope, { state: "saved" });
  }
}

export function endLandedDmAttempts({ state }: PublishedGroupRead): void {
  endLanded(chargeAttempts, "dm-charge", state);
  endLanded(splitAttempts, "dm-split", state);
  endLanded(draftAttempts, "dm-draft", state);
}

const DM_WRITE_DEADLINE_MS = 25_000;

type DmSend = (input: DmExpenseSend & { clientId: string }) => Promise<Pick<MutationAck, "expenseId" | "eventId">>;

/** A refusal says nothing about what went out under the same id before, so the bill is read before it is believed. */
function sendAgain(send: DmSend): DmSend {
  return async (input) => {
    try {
      return await send(input);
    } catch (error) {
      if (isUnknownOutcome(error) || endsAttempt(error) || !(await isExpenseRecorded(input.clientId))) throw error;
      return { expenseId: input.clientId, eventId: null };
    }
  };
}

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
  send: DmSend;
}): Promise<DmAttemptOutcome> {
  const current = store.getState().entries[scope];
  if (current?.state === "sending") return { kind: "unresolved" };

  const isRetry = current?.state === "unknown";
  let attempt: DmAttempt;
  let pendingView: V;
  if (isRetry) {
    attempt = current.attempt;
    pendingView = current.view;
  } else {
    const built = build();
    if ("redirect" in built) return { kind: "redirect", url: built.redirect };
    if ("error" in built) {
      writeEntry(store, scope, { state: "refused", message: built.error });
      return { kind: "refused", message: built.error };
    }
    const lateId = lateAttemptId(kind, scope);
    attempt = {
      clientId: lateId ?? attemptIdFor(kind, scope, sameBillInput(built.sent)),
      sent: built.sent,
      takesOver: lateId !== null,
    };
    pendingView = view;
  }
  const sendBill = isRetry || attempt.takesOver ? sendAgain(send) : send;

  const pending: DmAttemptEntry<V> = { state: "sending", attempt, view: pendingView };
  writeEntry(store, scope, pending);
  // Compare identity: every later write replaces the entry object.
  const isCurrent = () => store.getState().entries[scope] === pending;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Unknown, not refused: a refusal would mint a new client id and duplicate a late landing.
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new RequestError("write_unconfirmed"));
      void readGroup(attempt.sent.groupId).catch(() => undefined);
    }, DM_WRITE_DEADLINE_MS);
  });
  try {
    const ack = await Promise.race([sendBill({ ...attempt.sent, clientId: attempt.clientId }), deadline]);
    forgetAttemptId(kind, scope, attempt.clientId);
    if (!isCurrent()) return { kind: "unresolved" };
    writeEntry(store, scope, { state: "saved" });
    const notice = attempt.takesOver && ack.eventId === null ? ALREADY_SAVED_MESSAGE : undefined;
    return { kind: "saved", expenseId: ack.expenseId ?? "", notice };
  } catch (error) {
    if (endsAttempt(error)) forgetAttemptId(kind, scope, attempt.clientId);
    if (!isCurrent()) return { kind: "unresolved" };
    if (isUnknownOutcome(error)) {
      writeEntry(store, scope, { state: "unknown", attempt, view: pendingView });
      return { kind: "unresolved" };
    }
    if (isRetry && !endsAttempt(error)) keepLateAttemptId(kind, scope, attempt.clientId);
    const message = requestErrorMessage(error);
    writeEntry(store, scope, { state: "refused", message });
    return { kind: "refused", message };
  } finally {
    clearTimeout(timer);
  }
}
