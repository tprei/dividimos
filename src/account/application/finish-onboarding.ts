import type { OnboardingAck } from "@/account/domain/onboarding-ack";
import { decodeOnboardingAck } from "@/account/infrastructure/onboarding-wire";
import { toPgBytea } from "@/lib/e2ee/bytes";
import { type PixVaultV1, sealOwnPix } from "@/lib/e2ee/pix-vault";
import { rpc } from "@/lib/sync/client";
import { LedgerError } from "@/lib/sync/errors";
import { sessionUserId, ensureAccountKeys } from "@/lib/sync/keys";
import { getAuthGeneration } from "@/shared/backend/session";
import { useKeyStore } from "@/stores/key-store";

export async function completeOnboarding(input: {
  expectedUserId: string;
  handle: string;
  name: string;
  pix: PixVaultV1 | null;
}): Promise<OnboardingAck> {
  const handle = input.handle.trim().toLowerCase();
  const name = input.name.trim();
  if (!/^[a-z0-9_]{3,30}$/.test(handle)) throw new LedgerError("invalid_handle");
  if (name.length < 1 || name.length > 80) throw new LedgerError("invalid_name");
  const auth = getAuthGeneration();
  if ((await sessionUserId()) !== input.expectedUserId || getAuthGeneration() !== auth) {
    throw new LedgerError("unauthenticated");
  }
  let ct: string | null = null;
  if (input.pix !== null) {
    await ensureAccountKeys(input.expectedUserId);
    if (getAuthGeneration() !== auth) throw new LedgerError("unauthenticated");
    const account = useKeyStore.getState().account;
    if (account?.userId !== input.expectedUserId) throw new LedgerError("account_locked");
    ct = toPgBytea(await sealOwnPix(account, input.pix));
  }
  if (getAuthGeneration() !== auth) throw new LedgerError("unauthenticated");
  const ack = await rpc(
    "complete_onboarding",
    { p_handle: handle, p_name: name, p_pix_ct: ct },
    decodeOnboardingAck,
  );
  if (getAuthGeneration() !== auth) throw new LedgerError("unauthenticated");
  return ack;
}
