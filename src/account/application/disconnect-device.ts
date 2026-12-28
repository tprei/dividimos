import { disconnectDevice } from "@/keys/application/connected-devices";
import { settleAccountKeys } from "@/keys/application/unlock-account";
import { keepHostedRoomKeys } from "@/rooms/application/keep-hosted-room-keys";
import { refreshOwnPix } from "@/settlements/application/keep-pix-shared";
import { currentSession } from "@/shared/backend/session";
import { withinDeadline } from "@/shared/backend/write-deadline";
import { logSyncFailure } from "@/shared/kernel/request-error";

/**
 * Disconnecting a device replaces the account keys. The first Pix read makes this session know the
 * stored key, even one changed on the other device, and the last one seals it under the new keys.
 * The keys of the rooms this person hosts stay sealed under the old ones on the server, so this device
 * keeps its own copy first. No read may stop the disconnect: the other device can be in a thief's hands.
 */
export async function disconnectDeviceKeepingPixAndRooms(deviceId: string): Promise<void> {
  const session = currentSession();
  await withinDeadline(Promise.all([readPixKey(), keepHostedRoomKeys()])).catch(() => undefined);
  session.assertCurrent();
  try {
    await disconnectDevice(deviceId);
  } finally {
    // A lost answer leaves the account keys unresolved, whether or not the device was disconnected.
    await settleAccountKeys().catch((error: unknown) =>
      logSyncFailure("[keys] the account keys stayed unresolved after a disconnect:", error),
    );
    await withinDeadline(readPixKey()).catch(() => undefined);
  }
}

function readPixKey(): Promise<void> {
  return refreshOwnPix().catch((error: unknown) =>
    logSyncFailure("[pix] reading the key around a disconnect failed:", error),
  );
}
