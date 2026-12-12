import { Button } from "@/components/ui/button";

export interface SavePendingNoticeProps {
  onDiscardRequest?: () => void;
}

export function SavePendingNotice({ onDiscardRequest }: SavePendingNoticeProps) {
  return (
    <div className="mx-4 mt-3 flex items-center gap-2">
      <p
        role="status"
        className="rounded-[0.75rem] border border-border bg-card px-2.5 py-1.5 text-sm text-muted-foreground"
      >
        Salvando… se a conexão caiu, toque em Salvar de novo. A conta não será duplicada.
      </p>
      {onDiscardRequest ? (
        <Button variant="ghost" size="sm" onClick={onDiscardRequest}>
          Descartar
        </Button>
      ) : null}
    </div>
  );
}
