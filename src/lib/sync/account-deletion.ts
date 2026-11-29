import type { AccountDeletionPreview, AccountDeletionResponse, AccountDeletionWarning } from "@/lib/account-deletion";
import { decodeAccountDeletionResponse } from "@/lib/account-deletion";
import { clearAllClaimTokens } from "@/lib/claim-token-cache";
import { clearLinkAuthHandoff } from "@/lib/link-auth-handoff";
import { clearDraftIntent } from "@/lib/draft-intent";
import { removeAccountDraft } from "@/lib/bill-draft-isolation";
import { removeConfirmationPreferences } from "@/lib/confirmation-preferences";
import { removeNativePushConsent } from "@/lib/push/native-consent";
import { revokeAiConsent } from "@/lib/ai-consent";
import { removeOnboardingTour } from "@/hooks/use-onboarding-tour";
import { isAppleSignInAvailable, reauthorizeApple } from "@/lib/capacitor/auth";
import { wipeKeystore } from "@/lib/e2ee/keystore";
import { decodeLedgerBootstrap } from "@/lib/ledger/decode-group-overview";
import { balancesOf } from "@/lib/ledger/facts/fold";
import { wipeLedgerCache } from "@/lib/sync/ledger-cache";
import type { GroupLedgerMetadata } from "@/types/ledger";
import { useAppStore } from "@/stores/app-store";
import { registerAppleCredential } from "./apple-credential";
import {
  clearAccountDeletionMarker,
  completeAccountDeletionSignOut,
} from "./auth";
import { getAuthGeneration, getSupabase, rpc } from "./client";
import { requireReadyLedger } from "./encrypted-ledger-refresh";
import { LedgerError } from "./errors";
import { requestKeyringSync } from "./keys";

const PREVIEW_CONCURRENCY = 4;

export class AccountLocalWipeError extends Error {
  readonly causes: unknown[];

  constructor(causes: unknown[]) {
    super("local wipe failed");
    this.name = "AccountLocalWipeError";
    this.causes = causes;
  }
}

async function postDeletion(): Promise<AccountDeletionResponse | null> {
  const response = await fetch("/api/account/delete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ confirmation: "EXCLUIR" }),
  });
  const raw: unknown = await response.json();
  return decodeAccountDeletionResponse(raw);
}

async function currentSessionUserId(): Promise<string | null> {
  const supabase = getSupabase();
  const { data } = await supabase.auth.getSession();
  return data.session?.user.id ?? null;
}

async function finishSuccessfulDeletion(userId: string): Promise<void> {
  const wipeErrors: unknown[] = [];

  const signOut = await completeAccountDeletionSignOut(userId);
  if (!signOut.ok) wipeErrors.push(signOut.error);

  for (const removeKey of [
    removeAccountDraft,
    removeConfirmationPreferences,
    removeOnboardingTour,
    revokeAiConsent,
  ]) {
    try {
      removeKey(userId);
    } catch (error) {
      wipeErrors.push(error);
    }
  }
  try {
    removeNativePushConsent(userId);
  } catch (error) {
    wipeErrors.push(error);
  }
  try {
    clearDraftIntent();
    clearAllClaimTokens();
    clearLinkAuthHandoff();
  } catch (error) {
    wipeErrors.push(error);
  }
  try {
    await Promise.all([wipeKeystore(), wipeLedgerCache()]);
  } catch (error) {
    wipeErrors.push(error);
  }
  try {
    await useAppStore.persist.clearStorage();
  } catch (error) {
    wipeErrors.push(error);
  }

  clearAccountDeletionMarker();

  if (wipeErrors.length > 0) {
    throw new AccountLocalWipeError(wipeErrors);
  }
}

// The server refuses to delete an account linked to Apple until it holds a
// token it can revoke; inside the iOS app that token comes from one Apple
// sheet. Elsewhere the refusal reaches the screen, which explains it.
async function postDeletionWithAppleAuthorization(): Promise<AccountDeletionResponse | null> {
  const first = await postDeletion();
  if (first?.ok !== false || first.code !== "apple_reauthorization_required" || !isAppleSignInAvailable()) {
    return first;
  }
  const authorization = await reauthorizeApple();
  if (authorization.status !== "authorized") return first;
  await registerAppleCredential(authorization.authorizationCode);
  return postDeletion();
}

function warningName(meta: GroupLedgerMetadata): string {
  if (meta.group.kind === "dm" && meta.dmCounterparty !== null) return `Conversa com ${meta.dmCounterparty.name}`;
  return meta.group.name;
}

/** Without a complete verified fold the verdict is unknown, never settled. */
async function warningFor(meta: GroupLedgerMetadata, viewerId: string): Promise<AccountDeletionWarning | null> {
  const warning = { id: meta.group.id, name: warningName(meta) };
  const state = await requireReadyLedger(meta.group.id).catch(() => null);
  if (state === null) return { ...warning, state: "unavailable" };
  const owes = balancesOf(state).some((row) => row.kind === "user" && row.participantId === viewerId);
  return owes ? { ...warning, state: "outstanding" } : null;
}

/**
 * Every group this account is accepted or invited in whose own verified fold
 * shows a nonzero net, or whose fold this device cannot complete.
 */
export async function previewAccountDeletion(): Promise<AccountDeletionPreview> {
  const auth = getAuthGeneration();
  const [{ me, groups }] = await Promise.all([
    rpc("bootstrap_ledger", {}, decodeLedgerBootstrap),
    requestKeyringSync(),
  ]);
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

export async function deleteAccount(): Promise<AccountDeletionResponse> {
  const decoded = await postDeletionWithAppleAuthorization();
  if (!decoded) return { ok: false, code: "deletion_failed", retryable: true };
  if (decoded.ok) {
    const sessionUserId = await currentSessionUserId();
    if (sessionUserId !== decoded.userId) {
      return { ok: false, code: "deletion_failed", retryable: true };
    }
    await finishSuccessfulDeletion(decoded.userId);
  }
  return decoded;
}
