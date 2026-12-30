import { toPgBytea } from "@/shared/kernel/bytes";
import { clearPendingDeviceHandover, loadPendingDeviceHandover } from "../infrastructure/device-handover-storage";
import { useKeyStore } from "@/keys/application/keys-store";
import { listPasskeyBackups, type PasskeyBackupSummary } from "./back-up-account";
import { rpcVoid } from "@/shared/backend/rpc";
import { listAccountDevices } from "../infrastructure/device-approval-rpc";
import { RequestError } from "@/shared/kernel/request-error";
import {
  assertRecoveryAccount,
  completePendingDeviceHandover,
  ensureSessionAccountKeys,
  stageDeviceHandover,
  withholdAccount,
} from "./unlock-account";
import { currentSession } from "@/shared/backend/session";

export type ConnectedDevice = { id: string; label: string; lastSeenAt: string; current: boolean };
export type AccountSecurity = { backups: PasskeyBackupSummary[]; devices: ConnectedDevice[] };

export async function loadAccountSecurity(): Promise<AccountSecurity> {
  const [backups, devices] = await Promise.all([listPasskeyBackups(), listAccountDevices()]);
  return {
    backups,
    devices: devices.flatMap(({ id, label, lastSeenAt, revokedAt, current }) =>
      revokedAt === null ? [{ id, label, lastSeenAt, current }] : [],
    ),
  };
}

export async function disconnectDevice(deviceId: string): Promise<void> {
  const session = currentSession();
  if (!useKeyStore.getState().account) await ensureSessionAccountKeys();
  const userId = useKeyStore.getState().account?.userId;
  if (!userId) throw new RequestError("account_locked");
  const scope = { userId, session };
  await completePendingDeviceHandover(userId, session);
  const staged = await loadPendingDeviceHandover(userId);
  assertRecoveryAccount(scope);
  if (staged && staged.deviceId !== deviceId) {
    const devices = await listAccountDevices();
    assertRecoveryAccount(scope);
    if (devices.some((device) => device.id === staged.deviceId && device.revokedAt === null)) {
      throw new RequestError("device_disconnect_pending");
    }
    await clearPendingDeviceHandover(userId);
  }
  const request = await stageDeviceHandover({ ...scope, deviceId });
  try {
    await rpcVoid("revoke_device", {
      p_device_id: deviceId,
      p_identity_public_key: toPgBytea(request.identityPublicRaw),
      p_encryption_public_key: toPgBytea(request.encryptionPublicRaw),
      p_endorsement: toPgBytea(request.endorsement),
      p_expected_generation: request.expectedGeneration,
    });
  } catch (error) {
    // An answered refusal changed nothing; a lost answer may still have rotated.
    if (error instanceof RequestError && error.code !== "network" && error.code !== "unknown") {
      assertRecoveryAccount(scope);
      await clearPendingDeviceHandover(userId);
    } else {
      withholdAccount(scope);
    }
    throw error;
  }
  await completePendingDeviceHandover(userId, session);
  if (useKeyStore.getState().account?.generation !== request.generation) throw new RequestError("stale_account_key");
}
