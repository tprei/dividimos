import type { OnboardingInput } from "@/account/domain/onboarding";
import { decodeMe } from "@/people/infrastructure/profile-wire";
import type { PixVaultV1 } from "@/settlements/domain/pix-key";
import { loadMyPix, saveMyPix } from "@/settlements/application/pix-keys";
import { rpc } from "@/shared/backend/rpc";
import { currentSession } from "@/shared/backend/session";
import { RequestError } from "@/shared/kernel/request-error";

function isSameKey(left: PixVaultV1 | null, right: PixVaultV1 | null): boolean {
  return left?.type === right?.type && left?.key === right?.key;
}

/** Replaces only a key this sign-up sent. One saved from another device stays, also when it lands after the read. */
async function correctPix(
  pix: PixVaultV1,
  failed: readonly OnboardingInput[],
  isLastTry = false,
): Promise<{ keptAnotherPix: boolean }> {
  const session = currentSession();
  const stored = await loadMyPix();
  session.assertCurrent();
  if (stored.kind === "locked") throw new RequestError("account_locked");
  if (stored.kind === "ready" && !failed.some((sent) => isSameKey(sent.pix, stored.pix)))
    return { keptAnotherPix: true };
  try {
    await saveMyPix(pix, stored.kind === "missing" ? null : stored.ct);
  } catch (error) {
    if (isLastTry || !(error instanceof RequestError && error.code === "pix_changed")) throw error;
    return correctPix(pix, failed, true);
  }
  return { keptAnotherPix: false };
}

export async function correctOnboarding(
  input: OnboardingInput,
  failed: readonly OnboardingInput[],
): Promise<{ keptAnotherPix: boolean }> {
  const { pix } = input;
  const name = failed.some((sent) => sent.name !== input.name) ? input.name : undefined;
  const handle = failed.some((sent) => sent.handle !== input.handle) ? input.handle : undefined;
  const pixChanged = failed.some((sent) => !isSameKey(sent.pix, pix));
  const session = currentSession();
  const [profileSave, pixSave] = await Promise.allSettled([
    name !== undefined || handle !== undefined
      ? rpc("update_profile", { p_name: name, p_handle: handle }, decodeMe)
      : null,
    pix !== null && pixChanged ? correctPix(pix, failed) : { keptAnotherPix: false },
  ]);
  session.assertCurrent();
  if (profileSave.status === "rejected") throw profileSave.reason;
  if (pixSave.status === "rejected") throw pixSave.reason;
  return pixSave.value;
}
