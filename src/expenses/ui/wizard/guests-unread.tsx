import { CloudOff } from "lucide-react";
import { Button } from "@/shared/ui/button";

interface GuestsUnreadProps {
  retrying: boolean;
  onRetry: () => void;
  /** Saves the bill without them. Absent where another button already does. */
  onGoOn?: () => void;
}

export function GuestsUnread({ retrying, onRetry, onGoOn }: GuestsUnreadProps) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 border-t border-border py-1 pr-1 pl-4">
      <CloudOff aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <p role="alert" className="min-w-0 flex-1 basis-36 py-1 text-sm text-pretty">
        Não deu pra carregar os convidados
      </p>
      <div className="ml-auto flex flex-wrap justify-end">
        {onGoOn && (
          <Button type="button" variant="link" size="sm" onClick={onGoOn}>
            Seguir sem eles
          </Button>
        )}
        <Button type="button" variant="link" size="sm" pending={retrying} pendingLabel="Tentando…" onClick={onRetry}>
          Tentar de novo
        </Button>
      </div>
    </div>
  );
}
