"use client";

import { useId, useState } from "react";
import { motion } from "framer-motion";
import { AlertCircle, X } from "lucide-react";
import { Skeleton } from "@/shared/ui/skeleton";
import { Button } from "@/shared/ui/button";
import { haptics } from "@/shared/device/haptics";
import { popIn } from "@/shared/ui/animations";
import { ConnectedDeviceRow, type ConnectedDeviceSummary } from "@/account/ui/settings/connected-device-row";
import { PasskeyBackupCard, type PasskeyBackupSummary } from "@/account/ui/settings/passkey-backup-card";
import { RemoveLocalKeysSection } from "@/account/ui/settings/remove-local-keys-section";
import { SecurityConfirmPopover, type PendingConfirm } from "@/account/ui/settings/security-confirm-popover";

export interface SecuritySettingsProps {
  passkeySupported: boolean;
  backups: readonly PasskeyBackupSummary[] | null;
  devices: readonly ConnectedDeviceSummary[] | null;
  loadFailed: boolean;
  onRetryLoad: () => void;
  adding: boolean;
  removingBackupId: string | null;
  disconnectingDeviceId: string | null;
  removingLocalKeys: boolean;
  error: string | null;
  onDismissError: () => void;
  onAddPasskey: () => void;
  onRemoveBackup: (backupId: string) => void;
  onDisconnectDevice: (deviceId: string) => void;
  onRemoveLocalKeys: () => void;
}

export function SecuritySettings({
  passkeySupported,
  backups,
  devices,
  loadFailed,
  onRetryLoad,
  adding,
  removingBackupId,
  disconnectingDeviceId,
  removingLocalKeys,
  error,
  onDismissError,
  onAddPasskey,
  onRemoveBackup,
  onDisconnectDevice,
  onRemoveLocalKeys,
}: SecuritySettingsProps): React.JSX.Element {
  const headingId = useId();
  const devicesHeadingId = useId();
  const [confirm, setConfirm] = useState<PendingConfirm | null>(null);
  const loading = !loadFailed && (backups === null || devices === null);
  const working = adding || removingBackupId !== null || disconnectingDeviceId !== null || removingLocalKeys;

  const confirmAction = () => {
    if (!confirm) return;
    haptics.impact();
    if (confirm.kind === "backup") onRemoveBackup(confirm.id);
    else onDisconnectDevice(confirm.id);
    setConfirm(null);
  };

  return (
    <motion.section variants={popIn} initial="hidden" animate="visible" className="mt-6" aria-labelledby={headingId}>
      <h2 id={headingId} className="mb-3 text-lg font-bold">Segurança</h2>

      {error && (
        <div role="alert" className="mb-3 flex items-start gap-2 rounded-xl border border-destructive/25 bg-destructive/10 py-3 pr-1 pl-3 text-destructive-text">
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <p className="min-w-0 flex-1 text-sm leading-relaxed">{error}</p>
          <Button type="button" variant="ghost" size="icon" className="-my-2 shrink-0 text-destructive-text hover:bg-destructive/10 hover:text-destructive-text" aria-label="Dispensar aviso de segurança" onClick={onDismissError}>
            <X aria-hidden="true" />
          </Button>
        </div>
      )}

      {loadFailed && (
        <div className="space-y-3 rounded-2xl border bg-card p-4">
          <p role="alert" className="text-sm leading-relaxed text-destructive-text">Não deu para carregar a segurança da sua conta.</p>
          <Button type="button" variant="outline" size="lg" className="w-full" onClick={onRetryLoad}>
            Tentar novamente
          </Button>
        </div>
      )}

      {loading && (
        <div role="status" aria-label="Carregando segurança" aria-busy="true" className="space-y-3">
          <div className="flex items-center gap-3 rounded-2xl border bg-card p-4">
            <Skeleton className="size-10 shrink-0 rounded-xl" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-4 w-56 max-w-full" />
            </div>
          </div>
          <Skeleton className="h-32 rounded-2xl" />
        </div>
      )}

      {!loadFailed && backups !== null && devices !== null && (
        <>
          <PasskeyBackupCard
            backups={backups}
            passkeySupported={passkeySupported}
            adding={adding}
            working={working}
            removingBackupId={removingBackupId}
            onAddPasskey={() => {
              haptics.tap();
              onAddPasskey();
            }}
            onRemove={(id, anchor) => setConfirm({ kind: "backup", id, anchor })}
          />

          {devices.length > 0 && (
            <>
              <h3 id={devicesHeadingId} className="mt-5 mb-2 px-1 text-sm font-semibold text-muted-foreground">Aparelhos conectados</h3>
              <ul aria-labelledby={devicesHeadingId} className="divide-y overflow-hidden rounded-2xl border bg-card">
                {devices.map((device) => (
                  <ConnectedDeviceRow
                    key={device.id}
                    device={device}
                    disconnecting={disconnectingDeviceId === device.id}
                    disabled={working}
                    onDisconnect={(anchor) => setConfirm({ kind: "device", id: device.id, label: device.label, anchor })}
                  />
                ))}
              </ul>
            </>
          )}
        </>
      )}

      <RemoveLocalKeysSection working={working} removingLocalKeys={removingLocalKeys} onRemoveLocalKeys={onRemoveLocalKeys} />

      {confirm && (
        <SecurityConfirmPopover confirm={confirm} backups={backups} onConfirm={confirmAction} onClose={() => setConfirm(null)} />
      )}
    </motion.section>
  );
}
