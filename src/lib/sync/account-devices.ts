import { toPgBytea } from "@/lib/e2ee/bytes";
import { clearPendingDeviceHandover, loadPendingDeviceHandover } from "@/lib/e2ee/keystore";
import { useKeyStore } from "@/stores/key-store";
import { listPasskeyBackups, type PasskeyBackupSummary } from "./account-backups";
import { rpcVoid } from "./client";
import { getAuthGeneration } from "@/shared/backend/session";
import { listAccountDevices } from "./device-approval";
import { LedgerError } from "./errors";
import {
  assertRecoveryAccount,
  completePendingDeviceHandover,
  ensureSessionAccountKeys,
  stageDeviceHandover,
  withholdAccount,
} from "./keys";

export type ConnectedDevice = { id: string; label: string; lastSeenAt: string; current: boolean };
export type AccountSecurity = { backups: PasskeyBackupSummary[]; devices: ConnectedDevice[] };

export async function loadAccountSecurity(): Promise<AccountSecurity> {
  const [backups, devices] = await Promise.all([listPasskeyBackups(), listAccountDevices()]);
  return {
    backups,
    devices: devices.flatMap(({ id, label, lastSeenAt, revokedAt, current }) =>
      revokedAt === null ? [{ id, label, lastSeenAt, current }] : []),
  };
}

export async function disconnectDevice(deviceId: string): Promise<void> {
  const auth = getAuthGeneration();
  if (!useKeyStore.getState().account) await ensureSessionAccountKeys();
  const userId = useKeyStore.getState().account?.userId;
  if (!userId) throw new LedgerError("account_locked");
  const scope = { userId, auth };
  await completePendingDeviceHandover(userId, auth);
  const staged = await loadPendingDeviceHandover(userId);
  assertRecoveryAccount(scope);
  if (staged && staged.deviceId !== deviceId) {
    const devices = await listAccountDevices();
    assertRecoveryAccount(scope);
    if (devices.some((device) => device.id === staged.deviceId && device.revokedAt === null)) {
      throw new LedgerError("device_disconnect_pending");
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
    if (error instanceof LedgerError && error.code !== "network" && error.code !== "unknown") {
      assertRecoveryAccount(scope);
      await clearPendingDeviceHandover(userId);
    } else {
      withholdAccount(scope);
    }
    throw error;
  }
  await completePendingDeviceHandover(userId, auth);
  if (useKeyStore.getState().account?.generation !== request.generation) throw new LedgerError("stale_account_key");
}
