import type { PasskeyBackupSummary } from "@/account/ui/settings/passkey-backup-card";
import { Button } from "@/shared/ui/button";
import { Popover, PopoverContent, PopoverDescription, PopoverTitle } from "@/shared/ui/popover";

export type PendingConfirm =
  | { kind: "backup"; id: string; anchor: HTMLElement }
  | { kind: "device"; id: string; label: string; anchor: HTMLElement };

export function SecurityConfirmPopover({
  confirm,
  backups,
  onConfirm,
  onClose,
}: {
  confirm: PendingConfirm;
  backups: readonly PasskeyBackupSummary[] | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Popover
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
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
          <Button type="button" size="lg" variant="destructive" onClick={onConfirm}>
            {confirm.kind === "device" ? "Desconectar" : "Remover"}
          </Button>
          <Button type="button" size="lg" variant="outline" onClick={onClose}>
            Cancelar
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
