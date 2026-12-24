import type { SplitDraftStatus } from "@/rooms/domain/claims";
import { claimQuantityLabel } from "@/rooms/domain/claim-quantity";
import type { RoomItem } from "@/rooms/domain/room";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/ui/cn";
import { Money } from "@/shared/ui/money";

export function SplitStatusLine({ item, status, remainingCents }: {
  item: RoomItem;
  status: SplitDraftStatus;
  remainingCents: number | null;
}) {
  let message = "Tudo dividido";
  if (status.overTicks > 0) {
    message = `Passou ${claimQuantityLabel(item.quantityMilliunits, status.overTicks)} do item`;
  } else if (status.remainingTicks > 0) {
    message = `Falta ${claimQuantityLabel(item.quantityMilliunits, status.remainingTicks)}`;
  }
  const showAmount = status.overTicks === 0 && status.remainingTicks > 0 && remainingCents !== null;

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "flex items-baseline justify-between gap-3 border-t pt-3 text-sm",
        status.overTicks > 0 ? "text-destructive-text" : "text-muted-foreground",
      )}
    >
      <span>{message}</span>
      {showAmount && <Money cents={remainingCents} />}
    </div>
  );
}

export function SplitFooter({ busy, canSave, releasing, onClose }: {
  busy: boolean;
  canSave: boolean;
  releasing: boolean;
  onClose: () => void;
}) {
  return (
    <div className="flex gap-2">
      <Button
        type="button"
        variant="ghost"
        disabled={busy}
        onClick={onClose}
      >
        Cancelar
      </Button>
      <Button
        type="submit"
        disabled={!canSave}
        pending={busy}
        pendingLabel="Salvando…"
        className="flex-1"
      >
        {releasing ? "Liberar item" : "Salvar divisão"}
      </Button>
    </div>
  );
}
