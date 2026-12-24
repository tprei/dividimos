import { Check, KeyRound, ShieldCheck, ShieldOff } from "lucide-react";
import { formatBrazilianDate } from "@/shared/kernel/dates";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/ui/cn";

export interface PasskeyBackupSummary {
  id: string;
  createdAt: string;
}

function backupStatusTitle(count: number): string {
  if (count === 0) return "Sem backup";
  return count === 1 ? "Chave de acesso salva" : `${count} chaves de acesso salvas`;
}

export function PasskeyBackupCard({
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
                  className="shrink-0"
                  disabled={working}
                  pending={removing}
                  pendingLabel="Removendo…"
                  aria-label={removing ? `Removendo ${title.toLowerCase()}` : `Remover ${title.toLowerCase()}`}
                  onClick={(event) => onRemove(backup.id, event.currentTarget)}
                >
                  Remover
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
            pending={adding}
            pendingLabel="Criando chave de acesso…"
            onClick={onAddPasskey}
          >
            <KeyRound aria-hidden="true" />
            {saved ? "Adicionar outra chave" : "Adicionar chave de acesso"}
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
