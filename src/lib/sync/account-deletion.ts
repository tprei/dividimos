import type { AccountDeletionPreview, AccountDeletionResponse, AccountDeletionWarning } from "@/lib/account-deletion";
import { decodeAccountDeletionResponse } from "@/lib/account-deletion";
import { removeAccountDraft } from "@/lib/bill-draft-isolation";
import { removeConfirmationPreferences } from "@/lib/confirmation-preferences";
import { removeNativePushConsent } from "@/lib/push/native-consent";
import { revokeAiConsent } from "@/lib/ai-consent";
import { removeOnboardingTour } from "@/hooks/use-onboarding-tour";
import { isAppleSignInAvailable, reauthorizeApple } from "@/lib/capacitor/auth";
import { wipeKeystore } from "@/lib/e2ee/keystore";
import { balancesOf, userNetCents } from "@/lib/ledger/facts/fold";
import type { OpenedGroupMetadata } from "@/groups/domain/group-snapshot";
import { registerAppleCredential } from "./apple-credential";
import { completeAccountDeletionSignOut, currentSessionUserId } from "./auth";
import { getAuthGeneration } from "@/shared/backend/session";
import { LedgerError } from "./errors";
import { ensureAccountKeys } from "./keys";
import { requestKeyringSync, withdrawWebPushPreview } from "./keyring";
import { openLedgerBootstrap } from "./ledger-group-metadata";
import { requireReadyLedger } from "./ledger-read-context";
import { readSealedBootstrap } from "@/groups/infrastructure/group-rpc";

const PREVIEW_CONCURRENCY = 4;
const DELETE_REQUEST_DEADLINE_MS = 30_000;

type WarningGroup = Pick<OpenedGroupMetadata, "group" | "dmCounterparty">;

export class AccountLocalWipeError extends Error {
  readonly causes: unknown[];

  constructor(causes: unknown[]) {
    super("local wipe failed");
    this.name = "AccountLocalWipeError";
    this.causes = causes;
  }
}

export class AccountDeletionOutcomeUnknownError extends Error {
  constructor() {
    super("account deletion outcome unknown");
    this.name = "AccountDeletionOutcomeUnknownError";
  }
}

async function postDeletion(expectedUserId: string): Promise<AccountDeletionResponse | null> {
  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(), DELETE_REQUEST_DEADLINE_MS);
  let raw: unknown;
  try {
    const response = await fetch("/api/account/delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirmation: "EXCLUIR", expectedUserId }),
      signal: controller.signal,
    });
    raw = await response.json();
  } catch {
    throw new AccountDeletionOutcomeUnknownError();
  } finally {
    clearTimeout(deadline);
  }
  return decodeAccountDeletionResponse(raw);
}

async function finishSuccessfulDeletion(
  userId: string,
  auth: number,
  onOwnSignOutConfirmed?: (auth: number) => void,
): Promise<void> {
  const wipeErrors = await completeAccountDeletionSignOut(userId, auth, onOwnSignOutConfirmed);

  for (const removeKey of [
    removeAccountDraft,
    removeConfirmationPreferences,
    removeOnboardingTour,
    removeNativePushConsent,
    revokeAiConsent,
  ]) {
    try {
      removeKey(userId);
    } catch (error) {
      wipeErrors.push(error);
    }
  }
  try {
    await withdrawWebPushPreview(userId);
  } catch (error) {
    wipeErrors.push(error);
  }
  try {
    await wipeKeystore(userId);
  } catch (error) {
    wipeErrors.push(error);
  }

  if (wipeErrors.length > 0) {
    throw new AccountLocalWipeError(wipeErrors);
  }
}

// The server refuses to delete an account linked to Apple until it holds a
// token it can revoke; inside the iOS app that token comes from one Apple
// sheet. Elsewhere the refusal reaches the screen, which explains it.
async function postDeletionWithAppleAuthorization(
  expectedUserId: string,
  auth: number,
): Promise<AccountDeletionResponse | null> {
  const first = await postDeletion(expectedUserId);
  if (first?.ok !== false || first.code !== "apple_reauthorization_required" || !isAppleSignInAvailable()) {
    return first;
  }
  const authorization = await reauthorizeApple();
  if (authorization.status !== "authorized") return first;
  if (await currentSessionUserId() !== expectedUserId || getAuthGeneration() !== auth) {
    return { ok: false, code: "unauthenticated" };
  }
  await registerAppleCredential(authorization.authorizationCode);
  return postDeletion(expectedUserId);
}

function warningName(meta: WarningGroup): string {
  if (meta.group.kind === "dm" && meta.dmCounterparty !== null) return `Conversa com ${meta.dmCounterparty.name}`;
  return meta.group.name;
}

/** Without a complete verified fold the verdict is unknown, never settled. */
async function warningFor(meta: WarningGroup, viewerId: string): Promise<AccountDeletionWarning | null> {
  const warning = { id: meta.group.id, name: warningName(meta) };
  const state = await requireReadyLedger(meta.group.id).catch(() => null);
  if (state === null) return { ...warning, state: "unavailable" };
  const owes = userNetCents(balancesOf(state), viewerId) !== 0;
  return owes ? { ...warning, state: "outstanding" } : null;
}

/**
 * Every group this account is accepted or invited in whose own verified fold
 * shows a nonzero net, or whose fold this device cannot complete.
 */
export async function previewAccountDeletion(expectedUserId: string): Promise<AccountDeletionPreview> {
  const auth = getAuthGeneration();
  if (await currentSessionUserId() !== expectedUserId || getAuthGeneration() !== auth) {
    throw new LedgerError("unauthenticated");
  }
  await ensureAccountKeys(expectedUserId);
  if (getAuthGeneration() !== auth) throw new LedgerError("unauthenticated");
  const [wire] = await Promise.all([
    readSealedBootstrap(),
    requestKeyringSync(),
  ]);
  const { me, groups } = await openLedgerBootstrap(wire);
  const warnings = new Map<string, AccountDeletionWarning | null>();
  const queue = [...groups];
  const drain = async (): Promise<void> => {
    for (let meta = queue.shift(); meta !== undefined; meta = queue.shift()) {
      warnings.set(meta.group.id, await warningFor(meta, me.id));
    }
  };
  await Promise.all(Array.from({ length: Math.min(PREVIEW_CONCURRENCY, groups.length) }, drain));
  if (getAuthGeneration() !== auth) throw new LedgerError("unauthenticated");
  return {
    affectedGroups: groups.flatMap(({ group }) => {
      const warning = warnings.get(group.id);
      return warning ? [warning] : [];
    }),
  };
}

export async function deleteAccount(
  expectedUserId: string,
  onOwnSignOutConfirmed?: (auth: number) => void,
): Promise<AccountDeletionResponse> {
  const auth = getAuthGeneration();
  if (await currentSessionUserId() !== expectedUserId || getAuthGeneration() !== auth) {
    return { ok: false, code: "unauthenticated" };
  }
  const decoded = await postDeletionWithAppleAuthorization(expectedUserId, auth);
  if (!decoded) return { ok: false, code: "deletion_failed", retryable: true };
  if (decoded.ok) {
    if (expectedUserId !== decoded.userId) {
      return { ok: false, code: "deletion_failed", retryable: true };
    }
    await finishSuccessfulDeletion(decoded.userId, auth, onOwnSignOutConfirmed);
  }
  return decoded;
}
