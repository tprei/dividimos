import type { SealedPushPreview } from "@/lib/e2ee/web-push-preview";
import {
  PUSH_PREVIEW_ENVELOPE_MAX_CHARS,
  openWebPushPreview as openSealedPreview,
  parseSealedPushPreview,
} from "@/lib/e2ee/web-push-preview";
import {
  readWebPushPreviewOpening,
  readWebPushPreviewSession,
} from "@/lib/push/web-push-preview-store";

export type WebPushPreviewOutcome =
  | { kind: "group_name"; groupName: string }
  | { kind: "generic" };

export type WebPushPreviewBinding = {
  namespace: string;
  recipientUserId: string;
  eventId: number;
  sealed: unknown;
};

const GENERIC_OUTCOME: WebPushPreviewOutcome = { kind: "generic" };
const NAMESPACE_MAX_CHARS = 512;
const USER_ID_MAX_CHARS = 64;

export async function openWebPushPreview(binding: WebPushPreviewBinding): Promise<WebPushPreviewOutcome> {
  if (
    typeof binding !== "object" ||
    binding === null ||
    typeof binding.namespace !== "string" ||
    binding.namespace.length < 1 ||
    binding.namespace.length > NAMESPACE_MAX_CHARS ||
    typeof binding.recipientUserId !== "string" ||
    binding.recipientUserId.length < 1 ||
    binding.recipientUserId.length > USER_ID_MAX_CHARS ||
    !Number.isSafeInteger(binding.eventId) ||
    binding.eventId < 1
  ) {
    return GENERIC_OUTCOME;
  }
  let sealedText: string | undefined;
  try {
    sealedText = JSON.stringify(binding.sealed);
  } catch {
    return GENERIC_OUTCOME;
  }
  if (sealedText === undefined || sealedText.length > PUSH_PREVIEW_ENVELOPE_MAX_CHARS) return GENERIC_OUTCOME;
  // Where Notification is not exposed, the browser still refuses to display a notification without permission.
  if (typeof Notification !== "undefined" && Notification.permission !== "granted") return GENERIC_OUTCOME;
  const envelope = parseSealedPushPreview(binding.sealed);
  if (envelope === null || envelope.eventId !== binding.eventId) return GENERIC_OUTCOME;
  try {
    return await openWithActiveKey(binding, envelope);
  } catch {
    return GENERIC_OUTCOME;
  }
}

async function openWithActiveKey(
  binding: WebPushPreviewBinding,
  envelope: SealedPushPreview,
): Promise<WebPushPreviewOutcome> {
  const opening = await readWebPushPreviewOpening({
    namespace: binding.namespace,
    userId: binding.recipientUserId,
    groupId: envelope.groupId,
    epoch: envelope.epoch,
  });
  if (opening.active === null || opening.active.enabled !== true || opening.key === null) {
    return GENERIC_OUTCOME;
  }
  const groupName = await openSealedPreview({ key: opening.key, envelope });
  if (groupName === null) return GENERIC_OUTCOME;
  const recheck = await readWebPushPreviewSession({
    namespace: binding.namespace,
    userId: binding.recipientUserId,
  });
  if (recheck === null || recheck.enabled !== true) return GENERIC_OUTCOME;
  return { kind: "group_name", groupName };
}
