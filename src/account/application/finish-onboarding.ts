import type { OnboardingAck } from "@/account/domain/onboarding-ack";
import { decodeOnboardingAck } from "@/account/infrastructure/onboarding-wire";
import { toPgBytea } from "@/shared/kernel/bytes";
import { type PixVaultV1, sealOwnPix } from "@/settlements/infrastructure/pix-key-format";
import { rpc } from "@/shared/backend/rpc";
import { RequestError } from "@/shared/kernel/request-error";
import { sessionUserId, unlockAccountKeys } from "@/keys/application/unlock-account";
import { getAuthGeneration } from "@/shared/backend/session";
import { useKeyStore } from "@/keys/application/keys-store";

export async function completeOnboarding(input: {
  expectedUserId: string;
  handle: string;
  name: string;
  pix: PixVaultV1 | null;
}): Promise<OnboardingAck> {
  const handle = input.handle.trim().toLowerCase();
  const name = input.name.trim();
  if (!/^[a-z0-9_]{3,30}$/.test(handle)) throw new RequestError("invalid_handle");
  if (name.length < 1 || name.length > 80) throw new RequestError("invalid_name");
  const auth = getAuthGeneration();
  if ((await sessionUserId()) !== input.expectedUserId || getAuthGeneration() !== auth) {
    throw new RequestError("unauthenticated");
  }
  let ct: string | null = null;
  if (input.pix !== null) {
    await unlockAccountKeys(input.expectedUserId);
    if (getAuthGeneration() !== auth) throw new RequestError("unauthenticated");
    const account = useKeyStore.getState().account;
    if (account?.userId !== input.expectedUserId) throw new RequestError("account_locked");
    ct = toPgBytea(await sealOwnPix(account, input.pix));
  }
  if (getAuthGeneration() !== auth) throw new RequestError("unauthenticated");
  const ack = await rpc(
    "complete_onboarding",
    { p_handle: handle, p_name: name, p_pix_ct: ct },
    decodeOnboardingAck,
  );
  if (getAuthGeneration() !== auth) throw new RequestError("unauthenticated");
  return ack;
}
