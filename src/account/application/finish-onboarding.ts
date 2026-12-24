import { isValidHandle } from "@/people/domain/handle";
import type { OnboardingAck } from "@/account/domain/onboarding-ack";
import { decodeOnboardingAck } from "@/account/infrastructure/onboarding-wire";
import { toPgBytea } from "@/shared/kernel/bytes";
import { sealOwnPix } from "@/settlements/infrastructure/pix-key-format";
import { type PixVaultV1 } from "@/settlements/domain/pix-key";
import { rpc } from "@/shared/backend/rpc";
import { RequestError } from "@/shared/kernel/request-error";
import { sessionUserId, unlockAccountKeys } from "@/keys/application/unlock-account";
import { useKeyStore } from "@/keys/application/keys-store";
import { currentSession } from "@/shared/backend/session";

export async function completeOnboarding(input: {
  expectedUserId: string;
  handle: string;
  name: string;
  pix: PixVaultV1 | null;
}): Promise<OnboardingAck> {
  const handle = input.handle.trim().toLowerCase();
  const name = input.name.trim();
  if (!isValidHandle(handle)) throw new RequestError("invalid_handle");
  if (name.length < 1 || name.length > 80) throw new RequestError("invalid_name");
  const session = currentSession();
  if ((await sessionUserId()) !== input.expectedUserId || !session.isCurrent()) {
    throw new RequestError("unauthenticated");
  }
  let ct: string | null = null;
  if (input.pix !== null) {
    await unlockAccountKeys(input.expectedUserId);
    session.assertCurrent();
    const account = useKeyStore.getState().account;
    if (account?.userId !== input.expectedUserId) throw new RequestError("account_locked");
    ct = toPgBytea(await sealOwnPix(account, input.pix));
  }
  session.assertCurrent();
  const ack = await rpc(
    "complete_onboarding",
    { p_handle: handle, p_name: name, p_pix_ct: ct },
    decodeOnboardingAck,
  );
  session.assertCurrent();
  return ack;
}
