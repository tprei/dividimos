import type { RoomMoneyProjection } from "@/rooms/domain/room-preview";
import { Money } from "@/shared/ui/money";

const readPercent = new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 0 });
const cssPercent = new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 2 });

export function RoomProgress({ money }: { money: RoomMoneyProjection }) {
  const { claimedItemsCents, itemsSubtotalCents } = money;
  const claimed = itemsSubtotalCents > 0 ? claimedItemsCents / itemsSubtotalCents : 0;
  return (
    <section className="rounded-2xl border bg-card p-3" aria-label="Progresso da divisão">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-sm font-medium"><Money cents={claimedItemsCents} /> de <Money cents={itemsSubtotalCents} /> com dono</p>
        <span className="shrink-0 text-xs text-muted-foreground">{readPercent.format(claimed)}</span>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="Valor com dono" aria-valuemin={0} aria-valuemax={itemsSubtotalCents} aria-valuenow={claimedItemsCents}>
        <div className="h-full rounded-full bg-primary motion-safe:transition-[width] motion-safe:duration-300" style={{ width: cssPercent.format(claimed) }} />
      </div>
    </section>
  );
}
