import { deepFreeze } from "@/shared/kernel/deep-freeze";
import { RequestError, isUnknownOutcome } from "@/shared/kernel/request-error";
import type { AppendExpenseEditInput } from "@/ledger/application/write-inputs";
import type { AgreedCorrections } from "@/ledger/domain/settlement-record";
import { useKeyStore } from "@/keys/application/keys-store";
import { currentSession, type Session } from "@/shared/backend/session";

type EditSnapshot = Readonly<Pick<AppendExpenseEditInput, "expectedVersionNo" | "header" | "payload">>;

type IntentBase<Kind extends string> = Readonly<{
  kind: Kind;
  intentId: string;
  accountId: string;
  session: Session;
  groupId: string;
  targetId: string;
}>;

/** Payments corrected in the same write as the bill, so there is never one without the other. */
type WithCorrections = Readonly<{ corrections: AgreedCorrections | null }>;

export type EditIntent = IntentBase<"edit_expense"> & WithCorrections & Readonly<{ snapshot: EditSnapshot }>;
export type DeleteIntent = IntentBase<"delete_expense"> & WithCorrections;
export type RestoreIntent = IntentBase<"restore_expense">;
export type VoidIntent = IntentBase<"void_settlement">;
export type WriteIntent = EditIntent | DeleteIntent | RestoreIntent | VoidIntent;

function intentBase<Kind extends string>(kind: Kind, groupId: string, targetId: string): IntentBase<Kind> {
  const account = useKeyStore.getState().account;
  if (account === null) throw new RequestError("unauthenticated");
  return {
    kind,
    intentId: crypto.randomUUID(),
    accountId: account.userId,
    session: currentSession(),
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
  corrections?: AgreedCorrections | null;
}): EditIntent {
  const snapshot = structuredClone({
    expectedVersionNo: input.expectedVersionNo,
    header: input.header,
    payload: input.payload,
  });
  deepFreeze(snapshot);
  return {
    ...intentBase("edit_expense", input.groupId, input.expenseId),
    snapshot,
    corrections: input.corrections ?? null,
  };
}

export function newDeleteIntent(input: {
  groupId: string;
  expenseId: string;
  corrections?: AgreedCorrections | null;
}): DeleteIntent {
  return {
    ...intentBase("delete_expense", input.groupId, input.expenseId),
    corrections: input.corrections ?? null,
  };
}

export function newRestoreIntent(input: { groupId: string; expenseId: string }): RestoreIntent {
  return intentBase("restore_expense", input.groupId, input.expenseId);
}

export function newVoidIntent(input: { groupId: string; settlementId: string }): VoidIntent {
  return intentBase("void_settlement", input.groupId, input.settlementId);
}

/** Refuses a write whose account or session changed after the intent was created. */
export function assertIntentScope(intent: WriteIntent): void {
  const account = useKeyStore.getState().account;
  if (account === null || account.userId !== intent.accountId || !intent.session.isCurrent()) {
    throw new RequestError("unauthenticated");
  }
}

/**
 * Only these refusals keep the frozen bytes for a retry: an outcome that may
 * have landed, a read that could not classify it yet, or an epoch refusal that
 * reseals the expense on the next try. Any other error ends the intent.
 */
export function keepsFrozenWrite(error: unknown): boolean {
  return (
    isUnknownOutcome(error) || isEpochRefusal(error) || (error instanceof RequestError && error.code === "group_locked")
  );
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
