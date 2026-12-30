import { CloudOff } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/ui/cn";

export interface JoinersUnreadProps {
  textId: string;
  retrying: boolean;
  onRetry: () => void;
  className?: string;
}

export function JoinersUnread({ textId, retrying, onRetry, className }: JoinersUnreadProps) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-2", className)}>
      <CloudOff aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <p id={textId} role="alert" className="min-w-0 flex-1 basis-36 text-sm text-pretty">
        Não deu pra ver quem entra no grupo.
      </p>
      <Button
        type="button"
        variant="link"
        size="sm"
        className="-mr-3 ml-auto"
        pending={retrying}
        pendingLabel="Tentando…"
        onClick={onRetry}
      >
        Tentar de novo
      </Button>
    </div>
  );
}
