import { z } from "zod/mini";
import type { SealedPushPreview } from "@/notifications/infrastructure/sealed-preview";
import {
  PUSH_PREVIEW_ENVELOPE_MAX_CHARS,
  openWebPushPreview as openSealedPreview,
  parseSealedPushPreview,
} from "@/notifications/infrastructure/sealed-preview";
import {
  readWebPushPreviewOpening,
  readWebPushPreviewSession,
} from "@/keys/infrastructure/preview-key-storage";
import { WireString } from "@/shared/kernel/wire";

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

const BindingSchema = z.object({
  namespace: WireString.check(z.refine((value) => value.length >= 1 && value.length <= NAMESPACE_MAX_CHARS)),
  recipientUserId: WireString.check(z.refine((value) => value.length >= 1 && value.length <= USER_ID_MAX_CHARS)),
  eventId: z.int().check(z.gte(1)),
  sealed: z.optional(z.unknown()),
});

export async function openWebPushPreview(binding: WebPushPreviewBinding): Promise<WebPushPreviewOutcome> {
  const parsed = BindingSchema.safeParse(binding);
  if (!parsed.success) return GENERIC_OUTCOME;
  let sealedText: string | undefined;
  try {
    sealedText = JSON.stringify(parsed.data.sealed);
  } catch {
    return GENERIC_OUTCOME;
  }
  if (sealedText === undefined || sealedText.length > PUSH_PREVIEW_ENVELOPE_MAX_CHARS) return GENERIC_OUTCOME;
  // Where Notification is not exposed, the browser still refuses to display a notification without permission.
  if (typeof Notification !== "undefined" && Notification.permission !== "granted") return GENERIC_OUTCOME;
  const envelope = parseSealedPushPreview(parsed.data.sealed);
  if (envelope === null || envelope.eventId !== parsed.data.eventId) return GENERIC_OUTCOME;
  try {
    return await openWithActiveKey({ ...parsed.data, sealed: parsed.data.sealed }, envelope);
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
