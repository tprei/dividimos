import { disconnectDevice } from "@/keys/application/connected-devices";
import { settleAccountKeys } from "@/keys/application/unlock-account";
import { refreshOwnPix } from "@/settlements/application/keep-pix-shared";
import { currentSession } from "@/shared/backend/session";
import { logSyncFailure } from "@/shared/kernel/request-error";

const PIX_READ_DEADLINE_MS = 15_000;

/**
 * Disconnecting a device replaces the account keys. The first read makes this session know the
 * stored Pix key, even one changed on the other device, and the last one seals it under the new keys.
 * Neither may stop the disconnect: the other device can be in a thief's hands.
 */
export async function disconnectDeviceKeepingPix(deviceId: string): Promise<void> {
  const session = currentSession();
  await readPixKey();
  session.assertCurrent();
  try {
    await disconnectDevice(deviceId);
  } finally {
    // A lost answer leaves the account keys unresolved, whether or not the device was disconnected.
    await settleAccountKeys().catch((error: unknown) =>
      logSyncFailure("[keys] the account keys stayed unresolved after a disconnect:", error),
    );
    await readPixKey();
  }
}

async function readPixKey(): Promise<void> {
  const deadline = Promise.withResolvers<void>();
  const timer = setTimeout(deadline.resolve, PIX_READ_DEADLINE_MS);
  const read = refreshOwnPix().catch((error: unknown) =>
    logSyncFailure("[pix] reading the key around a disconnect failed:", error),
  );
  await Promise.race([read, deadline.promise]);
  clearTimeout(timer);
}
