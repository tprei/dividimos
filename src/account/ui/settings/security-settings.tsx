"use client";

import { useId } from "react";
import { AlertCircle, X } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { haptics } from "@/shared/device/haptics";
import { useConfirmation } from "@/shared/ui/use-confirmation";
import { SectionHeading } from "@/shared/ui/section-heading";
import { ConnectedDeviceRow, type ConnectedDeviceSummary } from "@/account/ui/settings/connected-device-row";
import { PasskeyBackupCard, type PasskeyBackupSummary } from "@/account/ui/settings/passkey-backup-card";
import { RemoveLocalKeysSection } from "@/account/ui/settings/remove-local-keys-section";
import { SecurityPlaceholder } from "@/account/ui/settings/security-placeholder";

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
  const { confirm, confirmation } = useConfirmation();
  const loading = !loadFailed && (backups === null || devices === null);
  const working = adding || removingBackupId !== null || disconnectingDeviceId !== null || removingLocalKeys;

  const askToDisconnect = async (device: ConnectedDeviceSummary) => {
    const confirmed = await confirm({
      title: `Desconectar ${device.label}?`,
      description: "Esse aparelho perde o acesso às suas contas, e seus grupos ganham chaves novas.",
      confirmLabel: "Desconectar",
    });
    if (confirmed) onDisconnectDevice(device.id);
  };

  const askToRemoveBackup = async (backupId: string) => {
    const confirmed = await confirm({
      title: "Remover chave de acesso?",
      description:
        backups !== null && backups.length > 1
          ? "Ela deixa de desbloquear suas contas. As outras continuam valendo."
          : "Sem backup, se perder o celular você depende dos seus grupos pra recuperar suas contas.",
      confirmLabel: "Remover",
    });
    if (confirmed) onRemoveBackup(backupId);
  };

  return (
    <section aria-labelledby={headingId}>
      <SectionHeading id={headingId} title="Segurança" />

      {error && (
        <div
          role="alert"
          className="mb-3 flex items-start gap-2 rounded-xl border border-destructive/25 bg-destructive/10 py-3 pr-1 pl-3 text-destructive-text"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <p className="min-w-0 flex-1 text-sm leading-relaxed">{error}</p>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="-my-2 shrink-0 text-destructive-text hover:bg-destructive/10 hover:text-destructive-text"
            aria-label="Dispensar aviso de segurança"
            onClick={onDismissError}
          >
            <X aria-hidden="true" />
          </Button>
        </div>
      )}

      {loadFailed && (
        <div className="space-y-3 rounded-2xl border bg-card p-4">
          <p role="alert" className="text-sm leading-relaxed text-destructive-text">
            Não deu para carregar a segurança da sua conta.
          </p>
          <Button type="button" variant="outline" size="lg" className="w-full" onClick={onRetryLoad}>
            Tentar novamente
          </Button>
        </div>
      )}

      {loading && (
        <div role="status" aria-label="Carregando segurança" aria-busy="true">
          <SecurityPlaceholder />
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
            onRemove={(id) => void askToRemoveBackup(id)}
          />

          {devices.length > 0 && (
            <>
              <h3 id={devicesHeadingId} className="mt-5 mb-2 text-sm font-semibold text-muted-foreground">
                Aparelhos conectados
              </h3>
              <ul aria-labelledby={devicesHeadingId} className="divide-y overflow-hidden rounded-2xl border bg-card">
                {devices.map((device) => (
                  <ConnectedDeviceRow
                    key={device.id}
                    device={device}
                    disconnecting={disconnectingDeviceId === device.id}
                    disabled={working}
                    onDisconnect={() => void askToDisconnect(device)}
                  />
                ))}
              </ul>
            </>
          )}
        </>
      )}

      <RemoveLocalKeysSection
        working={working}
        removingLocalKeys={removingLocalKeys}
        onRemoveLocalKeys={onRemoveLocalKeys}
      />

      {confirmation}
    </section>
  );
}
