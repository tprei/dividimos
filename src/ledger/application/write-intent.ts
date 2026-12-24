import { getAuthGeneration } from "@/shared/backend/session";
import { RequestError, isUnknownOutcome } from "@/shared/kernel/request-error";
import type { AppendExpenseEditInput } from "@/ledger/application/write-inputs";
import { useKeyStore } from "@/keys/application/keys-store";

type EditSnapshot = Readonly<Pick<AppendExpenseEditInput, "expectedVersionNo" | "header" | "payload">>;

type IntentBase<Kind extends string> = Readonly<{
  kind: Kind;
  intentId: string;
  accountId: string;
  authGeneration: number;
  groupId: string;
  targetId: string;
}>;

export type EditIntent = IntentBase<"edit_expense"> & Readonly<{ snapshot: EditSnapshot }>;
export type DeleteIntent = IntentBase<"delete_expense">;
export type RestoreIntent = IntentBase<"restore_expense">;
export type VoidIntent = IntentBase<"void_settlement">;
export type WriteIntent = EditIntent | DeleteIntent | RestoreIntent | VoidIntent;

function deepFreeze(value: unknown): void {
  if (!(value instanceof Object) || Object.isFrozen(value)) return;
  Object.freeze(value);
  for (const child of Object.values(value)) deepFreeze(child);
}

function intentBase<Kind extends string>(kind: Kind, groupId: string, targetId: string): IntentBase<Kind> {
  const account = useKeyStore.getState().account;
  if (account === null) throw new RequestError("unauthenticated");
  return {
    kind,
    intentId: crypto.randomUUID(),
    accountId: account.userId,
    authGeneration: getAuthGeneration(),
    groupId,
    targetId,
  };
}

export function newEditIntent(input: {
  groupId: string;
  expenseId: string;
  expectedVersionNo: number;
  header: AppendExpenseEditInput["header"];
  payload: AppendExpenseEditInput["payload"];
}): EditIntent {
  const snapshot = structuredClone({
    expectedVersionNo: input.expectedVersionNo,
    header: input.header,
    payload: input.payload,
  });
  deepFreeze(snapshot);
  return { ...intentBase("edit_expense", input.groupId, input.expenseId), snapshot };
}

export function newDeleteIntent(input: { groupId: string; expenseId: string }): DeleteIntent {
  return intentBase("delete_expense", input.groupId, input.expenseId);
}

export function newRestoreIntent(input: { groupId: string; expenseId: string }): RestoreIntent {
  return intentBase("restore_expense", input.groupId, input.expenseId);
}

export function newVoidIntent(input: { groupId: string; settlementId: string }): VoidIntent {
  return intentBase("void_settlement", input.groupId, input.settlementId);
}

/** Refuses a write whose account or auth generation changed after the intent was created. */
export function assertIntentScope(intent: WriteIntent): void {
  const account = useKeyStore.getState().account;
  if (account === null || account.userId !== intent.accountId || getAuthGeneration() !== intent.authGeneration) {
    throw new RequestError("unauthenticated");
  }
}

/**
 * Only these refusals keep the frozen bytes for a retry: an outcome that may
 * have landed, a read that could not classify it yet, or an epoch refusal that
 * reseals the expense on the next try. Any other error ends the intent.
 */
export function keepsFrozenWrite(error: unknown): boolean {
  return isUnknownOutcome(error) || isEpochRefusal(error) || (error instanceof RequestError && error.code === "group_locked");
}

export function isEpochRefusal(error: unknown): boolean {
  return error instanceof RequestError && (error.code === "stale_epoch" || error.code === "epoch_rotation_required");
}

export type WriteSlot<T extends WriteIntent> = {
  run<R>(key: string, create: () => T | Promise<T>, send: (intent: T) => Promise<R>): Promise<R>;
};

/**
 * Holds the intent behind one control, so a repeat of the same request after an
 * unresolved outcome reuses the intent and resends the same frozen bytes.
 */
export function createWriteSlot<T extends WriteIntent>(): WriteSlot<T> {
  let held: { key: string; intent: T } | null = null;
  return {
    async run<R>(key: string, create: () => T | Promise<T>, send: (intent: T) => Promise<R>): Promise<R> {
      const intent = held?.key === key ? held.intent : await create();
      held = { key, intent };
      try {
        const result = await send(intent);
        if (held?.intent === intent) held = null;
        return result;
      } catch (error) {
        if (!keepsFrozenWrite(error) && held?.intent === intent) held = null;
        throw error;
      }
    },
  };
}
