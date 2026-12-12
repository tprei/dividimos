"use client";

import { useId, useRef, useState } from "react";
import { motion } from "framer-motion";
import { AlertCircle, Check, KeyRound, Loader2, ShieldCheck, ShieldOff, Smartphone, X } from "lucide-react";
import { timeAgo } from "@/components/keys/relative-time";
import { Skeleton } from "@/components/shared/skeleton";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverDescription, PopoverTitle } from "@/components/ui/popover";
import { haptics } from "@/hooks/use-haptics";
import { popIn } from "@/lib/animations";
import { formatBrazilianDate } from "@/lib/datetime";
import { cn } from "@/lib/utils";

export interface PasskeyBackupSummary {
  id: string;
  createdAt: string;
}

export interface ConnectedDeviceSummary {
  id: string;
  label: string;
  lastSeenAt: string;
  current: boolean;
}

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

type PendingConfirm =
  | { kind: "backup"; id: string; anchor: HTMLElement }
  | { kind: "device"; id: string; label: string; anchor: HTMLElement };

function backupStatusTitle(count: number): string {
  if (count === 0) return "Sem backup";
  return count === 1 ? "Chave de acesso salva" : `${count} chaves de acesso salvas`;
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
  const [confirmLocalKeys, setConfirmLocalKeys] = useState(false);
  const cancelLocalKeysRef = useRef<HTMLButtonElement>(null);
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
          <Button type="button" variant="ghost" size="icon-lg" className="-my-2 shrink-0 text-destructive-text hover:bg-destructive/10 hover:text-destructive-text" aria-label="Dispensar aviso de segurança" onClick={onDismissError}>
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
          <BackupCard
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
                  <DeviceRow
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

      <div className="mt-5">
        <h3 className="mb-1 px-1 text-sm font-semibold text-muted-foreground">Chaves neste aparelho</h3>
        <Dialog
          open={confirmLocalKeys || removingLocalKeys}
          onOpenChange={setConfirmLocalKeys}
          dismissable={!removingLocalKeys}
        >
          <DialogTrigger
            disabled={working}
            render={
              <Button
                type="button"
                variant="ghost"
                className="h-auto min-h-11 max-w-full justify-start whitespace-normal px-3 py-2 text-start text-destructive-text hover:bg-destructive/10 hover:text-destructive-text focus-visible:ring-foreground dark:hover:bg-destructive/10"
              />
            }
          >
            Remover chaves deste aparelho
          </DialogTrigger>
          <DialogContent showCloseButton={false} initialFocus={cancelLocalKeysRef}>
            <DialogHeader className="gap-2">
              <DialogTitle>Remover chaves deste aparelho?</DialogTitle>
              <DialogDescription className="space-y-2 text-base leading-normal">
                <span className="block">Você vai sair da conta e precisará desbloquear seus dados neste aparelho ao entrar de novo.</span>
                <span className="block">Sem outro aparelho ou backup, você pode perder de vez o acesso aos dados que só este aparelho consegue abrir.</span>
                <span className="block">Sua conta, seus backups e as chaves dos outros aparelhos ficam como estão.</span>
              </DialogDescription>
            </DialogHeader>
            <p role="status" className="text-sm leading-relaxed text-muted-foreground empty:sr-only">
              {removingLocalKeys ? "Removendo chaves e saindo…" : null}
            </p>
            <DialogFooter className="flex-col">
              <Button
                ref={cancelLocalKeysRef}
                type="button"
                size="lg"
                variant="outline"
                className="focus-visible:ring-foreground"
                disabled={removingLocalKeys}
                onClick={() => setConfirmLocalKeys(false)}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                size="lg"
                variant="destructive"
                className="h-auto min-h-11 whitespace-normal py-2 focus-visible:ring-foreground aria-disabled:opacity-50 dark:text-foreground"
                disabled={working}
                focusableWhenDisabled
                aria-busy={removingLocalKeys}
                onClick={() => {
                  if (working) return;
                  setConfirmLocalKeys(false);
                  haptics.impact();
                  onRemoveLocalKeys();
                }}
              >
                Remover chaves e sair
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>

      {confirm && (
        <Popover open onOpenChange={(next) => { if (!next) setConfirm(null); }}>
          <PopoverContent anchor={confirm.anchor} finalFocus={() => confirm.anchor}>
            {confirm.kind === "device" ? (
              <>
                <PopoverTitle className="break-words">Desconectar {confirm.label}?</PopoverTitle>
                <PopoverDescription className="leading-relaxed">
                  Esse aparelho perde o acesso às suas contas, e todos os seus grupos ganham chaves novas.
                </PopoverDescription>
              </>
            ) : (
              <>
                <PopoverTitle>Remover chave de acesso?</PopoverTitle>
                <PopoverDescription className="leading-relaxed">
                  {backups !== null && backups.length > 1
                    ? "Ela deixa de desbloquear suas contas. As outras continuam valendo."
                    : "Sem backup, se perder o celular você depende dos seus grupos para recuperar."}
                </PopoverDescription>
              </>
            )}
            <div className="flex flex-col gap-2">
              <Button type="button" size="lg" variant="destructive" onClick={confirmAction}>
                {confirm.kind === "device" ? "Desconectar" : "Remover"}
              </Button>
              <Button type="button" size="lg" variant="outline" onClick={() => setConfirm(null)}>
                Cancelar
              </Button>
            </div>
          </PopoverContent>
        </Popover>
      )}
    </motion.section>
  );
}

function BackupCard({
  backups,
  passkeySupported,
  adding,
  working,
  removingBackupId,
  onAddPasskey,
  onRemove,
}: {
  backups: readonly PasskeyBackupSummary[];
  passkeySupported: boolean;
  adding: boolean;
  working: boolean;
  removingBackupId: string | null;
  onAddPasskey: () => void;
  onRemove: (id: string, anchor: HTMLElement) => void;
}) {
  const count = backups.length;
  const saved = count > 0;
  return (
    <div className="overflow-hidden rounded-2xl border bg-card">
      <div className="flex items-start gap-3 p-4">
        <div
          className={cn(
            "flex size-10 shrink-0 items-center justify-center rounded-xl",
            saved ? "bg-success/10 text-success-text" : "bg-muted text-muted-foreground",
          )}
        >
          {saved ? <ShieldCheck aria-hidden="true" className="size-5" /> : <ShieldOff aria-hidden="true" className="size-5" />}
        </div>
        <div className="min-w-0 space-y-1">
          <p className="flex items-center gap-1.5 text-base font-semibold">
            {backupStatusTitle(count)}
            {saved && <Check aria-hidden="true" className="size-4 text-success-text" strokeWidth={2.5} />}
          </p>
          <p className="text-sm leading-relaxed text-muted-foreground">
            {saved
              ? "Se perder o celular, você recupera suas contas com a chave de acesso."
              : "Se perder o celular, seus grupos liberam suas contas de novo. O que só você via não volta."}
          </p>
        </div>
      </div>

      {saved && (
        <ul className="divide-y border-t">
          {backups.map((backup, index) => {
            const title = count > 1 ? `Chave de acesso ${index + 1}` : "Chave de acesso";
            const removing = removingBackupId === backup.id;
            return (
              <li key={backup.id} className="flex min-h-16 items-center gap-3 px-4 py-3">
                <KeyRound aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">{title}</p>
                  <p className="truncate text-xs text-muted-foreground">Criada em {formatBrazilianDate(backup.createdAt)}</p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 shrink-0"
                  disabled={working}
                  aria-busy={removing}
                  aria-label={removing ? `Removendo ${title.toLowerCase()}` : `Remover ${title.toLowerCase()}`}
                  onClick={(event) => onRemove(backup.id, event.currentTarget)}
                >
                  {removing && <Loader2 aria-hidden="true" className="motion-safe:animate-spin" />}
                  {removing ? "Removendo…" : "Remover"}
                </Button>
              </li>
            );
          })}
        </ul>
      )}

      <div className="border-t p-4">
        {passkeySupported ? (
          <Button
            type="button"
            size="lg"
            variant={saved ? "outline" : "default"}
            className="w-full gap-2"
            disabled={working}
            aria-busy={adding}
            onClick={onAddPasskey}
          >
            {adding ? <Loader2 aria-hidden="true" className="motion-safe:animate-spin" /> : <KeyRound aria-hidden="true" />}
            {adding ? "Criando chave de acesso…" : saved ? "Adicionar outra chave" : "Adicionar chave de acesso"}
          </Button>
        ) : (
          <p className="text-sm leading-relaxed text-muted-foreground">
            Por enquanto, a chave de acesso só pode ser criada no Dividimos pelo navegador.
          </p>
        )}
      </div>
    </div>
  );
}

function DeviceRow({
  device,
  disconnecting,
  disabled,
  onDisconnect,
}: {
  device: ConnectedDeviceSummary;
  disconnecting: boolean;
  disabled: boolean;
  onDisconnect: (anchor: HTMLElement) => void;
}) {
  return (
    <li className="flex min-h-16 items-center gap-3 px-4 py-3">
      <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">
        <Smartphone aria-hidden="true" className="size-5" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold" title={device.label}>{device.label}</p>
        {!device.current && <p className="truncate text-xs text-muted-foreground">Usado {timeAgo(device.lastSeenAt)}</p>}
      </div>
      {device.current ? (
        <Chip tone="primary">Este aparelho</Chip>
      ) : (
        <Button
          type="button"
          variant="outline"
          className="min-h-11 shrink-0"
          disabled={disabled}
          aria-busy={disconnecting}
          aria-label={disconnecting ? `Desconectando ${device.label}` : `Desconectar ${device.label}`}
          onClick={(event) => onDisconnect(event.currentTarget)}
        >
          {disconnecting && <Loader2 aria-hidden="true" className="motion-safe:animate-spin" />}
          {disconnecting ? "Desconectando…" : "Desconectar"}
        </Button>
      )}
    </li>
  );
}
