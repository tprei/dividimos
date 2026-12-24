import { useId } from "react";
import { isItemIcon } from "@/expenses/domain/item-icons";
import { ItemIcon } from "@/expenses/ui/item-icon";
import { formatRoomTicks } from "@/rooms/domain/claim-quantity";
import type { RoomLeftoverItem } from "@/rooms/domain/room-leftovers";
import type { RoomMoneyProjection } from "@/rooms/domain/room-preview";
import { haptics } from "@/shared/device/haptics";
import { cn } from "@/shared/ui/cn";
import { Money } from "@/shared/ui/money";

type LeftoverItemsProps = {
  leftovers: RoomLeftoverItem[];
  money: RoomMoneyProjection | null;
  uncheckedIds: ReadonlySet<string>;
  locked: boolean;
  onToggle: (itemId: string) => void;
};

export function LeftoverItems({ leftovers, money, uncheckedIds, locked, onToggle }: LeftoverItemsProps) {
  const headingId = useId();
  const showIcons = leftovers.some(({ item }) => isItemIcon(item.icon));
  return (
    <section aria-labelledby={headingId} className="space-y-2">
      <h2 id={headingId} className="px-1 text-sm font-bold">Itens restantes</h2>
      {leftovers.length === 0 ? (
        <p className="rounded-2xl border border-dashed p-4 text-sm text-muted-foreground">Todos os itens já têm dono.</p>
      ) : (
        <ul className="divide-y rounded-2xl border bg-card">
          {leftovers.map(({ item, leftoverTicks, capacityTicks }) => {
            const leftoverCents = money?.byItem[item.id].unclaimedCents;
            return (
              <li key={item.id}>
                <label className={cn("flex min-h-15 items-center gap-3 px-4 py-2.5", !locked && "cursor-pointer")}>
                  <input
                    type="checkbox"
                    className="size-5 shrink-0 accent-primary"
                    checked={!uncheckedIds.has(item.id)}
                    disabled={locked}
                    onChange={() => {
                      haptics.selectionChanged();
                      onToggle(item.id);
                    }}
                  />
                  {showIcons && <ItemIcon icon={item.icon} />}
                  <span className="min-w-0 flex-1">
                    <span className="block leading-5 font-bold wrap-anywhere">{item.description}</span>
                    <span className="block text-sm text-muted-foreground tabular-nums">
                      Sobrou {formatRoomTicks(leftoverTicks)} de {formatRoomTicks(capacityTicks)}
                    </span>
                  </span>
                  {leftoverCents !== undefined && <Money cents={leftoverCents} size="sm" className="text-muted-foreground" />}
                </label>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
