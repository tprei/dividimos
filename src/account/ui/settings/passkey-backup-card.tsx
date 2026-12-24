import { KeyRound, ShieldCheck, ShieldOff } from "lucide-react";
import { formatBrazilianDate } from "@/shared/kernel/dates";
import { Button } from "@/shared/ui/button";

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
      <div className="flex gap-3 px-4 py-3">
        {saved
          ? <ShieldCheck aria-hidden="true" className="size-5 shrink-0 text-success-text" />
          : <ShieldOff aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />}
        <div className="min-w-0 space-y-0.5">
          <p className="text-base leading-5 font-semibold">{backupStatusTitle(count)}</p>
          <p className="text-sm leading-5 text-muted-foreground">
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
              <li key={backup.id} className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2">
                <KeyRound aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1 basis-24">
                  <p className="text-base leading-5 font-semibold">{title}</p>
                  <p className="text-sm leading-5 text-muted-foreground">Criada em {formatBrazilianDate(backup.createdAt)}</p>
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
            className="h-auto min-h-11 w-full gap-2 py-2 whitespace-normal"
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
