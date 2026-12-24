import {
  AccountDeletionOutcomeUnknownError,
  AccountLocalWipeError,
  deleteAccount,
} from "@/account/application/delete-account";
import type { AccountDeletionResponse } from "@/account/domain/account-deletion";
import { currentSession, type Session } from "@/shared/backend/session";

export type DeletionOutcome =
  | { kind: "deleted"; leftLocalData: boolean }
  | { kind: "refused"; code: Extract<AccountDeletionResponse, { ok: false }>["code"] }
  /** The request was sent and no answer came back. */
  | { kind: "unknown" }
  | { kind: "failed" }
  /** Another account took over meanwhile. The screen that asked must not say or open anything. */
  | { kind: "session_changed" };

type Attempt = { outcome: DeletionOutcome; problem?: unknown };

async function attemptDeletion(userId: string, onOwnSignOut: (session: Session) => void): Promise<Attempt> {
  try {
    const result = await deleteAccount(userId, onOwnSignOut);
    if (result.ok) return { outcome: { kind: "deleted", leftLocalData: false } };
    return { outcome: { kind: "refused", code: result.code }, problem: result };
  } catch (error) {
    if (error instanceof AccountLocalWipeError) {
      return { outcome: { kind: "deleted", leftLocalData: true }, problem: error };
    }
    const kind = error instanceof AccountDeletionOutcomeUnknownError ? "unknown" : "failed";
    return { outcome: { kind }, problem: error };
  }
}

/**
 * Deletes the account shown on a screen and says what that screen may do next.
 * Deleting signs the account out, which starts a new session, so the session
 * that counts is the one its own sign-out leaves behind.
 */
export async function deleteAccountOnScreen(userId: string, screen: string): Promise<DeletionOutcome> {
  let session = currentSession();
  const { outcome, problem } = await attemptDeletion(userId, (left) => {
    session = left;
  });
  if (session.isCurrent()) return outcome;
  if (problem !== undefined) {
    console.error(`[${screen}] account deletion ended after the session changed:`, outcome.kind, problem);
  }
  return { kind: "session_changed" };
}

export function deletedAccountHref({ leftLocalData }: { leftLocalData: boolean }): string {
  return leftLocalData ? "/excluir-conta?excluida=1&limpeza=parcial" : "/excluir-conta?excluida=1";
}
