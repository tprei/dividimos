import { cachedPreviewKey } from "@/keys/application/epoch-keys";
import { keySession } from "@/keys/application/key-session";
import { keystoreOwnerId } from "@/keys/application/trusted-keys";
import {
  revokeWebPushPreviewConsent,
  grantWebPushPreviewConsent,
  hasWebPushPreviewConsent,
  webPushPermissionGranted,
} from "@/keys/infrastructure/preview-consent";
import {
  closeWebPushPreviewSession,
  type WebPushPreviewKeyEntry,
  replaceWebPushPreviewKeys,
} from "@/keys/infrastructure/preview-key-storage";
import { currentSession } from "@/shared/backend/session";
import { getSupabaseStorageNamespace } from "@/shared/backend/storage-namespace";

// Keys may remain on this device only while the choice holds, so a failed removal restores the choice.
export async function withdrawWebPushPreview(userId: string): Promise<void> {
  revokeWebPushPreviewConsent(userId);
  try {
    await closeWebPushPreviewSession({ namespace: getSupabaseStorageNamespace(), userId });
  } catch (error) {
    grantWebPushPreviewConsent(userId);
    throw error;
  }
}

// No await between the consent check and the store write: a concurrent withdrawal cannot interleave.
export async function publishWebPushPreviewKeys(): Promise<void> {
  const ownerId = keystoreOwnerId();
  if (ownerId === null || !hasWebPushPreviewConsent(ownerId)) return;
  if (!webPushPermissionGranted()) {
    // Revoked browser permission ends the choice; the worker refuses these keys without permission anyway.
    await withdrawWebPushPreview(ownerId);
    return;
  }
  const session = currentSession();
  const keys: WebPushPreviewKeyEntry[] = [];
  for (const [groupId, epoch] of keySession.currentEpochs) {
    const key = cachedPreviewKey(`${groupId}:${epoch}`, session);
    if (key !== null) keys.push({ groupId, epoch, key });
  }
  await replaceWebPushPreviewKeys({ namespace: getSupabaseStorageNamespace(), userId: ownerId, keys });
}
