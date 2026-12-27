import type { OnboardingInput } from "@/account/domain/onboarding";
import { decodeMe } from "@/people/infrastructure/profile-wire";
import { saveMyPix } from "@/settlements/application/pix-keys";
import { rpc } from "@/shared/backend/rpc";
import { currentSession } from "@/shared/backend/session";

export async function correctOnboarding(input: OnboardingInput, failed: readonly OnboardingInput[]): Promise<void> {
  const { pix } = input;
  const name = failed.some((sent) => sent.name !== input.name) ? input.name : undefined;
  const handle = failed.some((sent) => sent.handle !== input.handle) ? input.handle : undefined;
  const pixChanged = failed.some((sent) => sent.pix?.type !== pix?.type || sent.pix?.key !== pix?.key);
  const session = currentSession();
  const saves = await Promise.allSettled([
    name !== undefined || handle !== undefined
      ? rpc("update_profile", { p_name: name, p_handle: handle }, decodeMe)
      : null,
    pix !== null && pixChanged ? saveMyPix(pix) : null,
  ]);
  session.assertCurrent();
  for (const save of saves) {
    if (save.status === "rejected") throw save.reason;
  }
}
