import type { AccountDeletionResponse } from "@/lib/account-deletion";
import { decodeAccountDeletionResponse } from "@/lib/account-deletion";
import { removeAccountDraft } from "@/lib/bill-draft-isolation";
import { removeConfirmationPreferences } from "@/lib/confirmation-preferences";
import { removeNativePushConsent } from "@/lib/push/native-consent";
import { revokeAiConsent } from "@/lib/ai-consent";
import { removeOnboardingTour } from "@/hooks/use-onboarding-tour";
import { isAppleSignInAvailable, reauthorizeApple } from "@/lib/capacitor/auth";
import { wipeKeystore } from "@/lib/e2ee/keystore";
import { registerAppleCredential } from "./apple-credential";
import { completeAccountDeletionSignOut, currentSessionUserId } from "./auth";
import { getAuthGeneration } from "./client";
import { withdrawWebPushPreview } from "./keyring";

export class AccountLocalWipeError extends Error {
  readonly causes: unknown[];

  constructor(causes: unknown[]) {
    super("local wipe failed");
    this.name = "AccountLocalWipeError";
    this.causes = causes;
  }
}

async function postDeletion(expectedUserId: string): Promise<AccountDeletionResponse | null> {
  const response = await fetch("/api/account/delete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ confirmation: "EXCLUIR", expectedUserId }),
  });
  const raw: unknown = await response.json();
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
