import type { Ref } from "react";
import { Check, CircleCheck } from "lucide-react";
import { roomMoney } from "@/marketing/domain/room-money";
import { boardSubtitle } from "@/rooms/domain/board-header";
import { pickRows } from "@/rooms/domain/pick-rows";
import type { RoomView } from "@/rooms/domain/room";
import { explainParticipantTotal } from "@/rooms/domain/room-preview";
import { useRoomPeople } from "@/rooms/ui/board/use-room-people";
import { buttonVariants } from "@/shared/ui/button-variants";
import { cn } from "@/shared/ui/cn";
import { AppHeader } from "./app-header";
import { ExplainedAmount } from "./explained-amount";
import { RoomRow, type RoomPicks } from "./room-row";
import styles from "./room-screen.module.css";

interface RoomScreenProps {
  view: RoomView;
  arriving: boolean;
  picks: RoomPicks;
  done: boolean;
  titleRef: Ref<HTMLHeadingElement>;
  onDone: () => void;
}

export function RoomScreen({ view, arriving, picks, done, titleRef, onDone }: RoomScreenProps) {
  const { room } = view;
  const people = useRoomPeople(room);
  const money = roomMoney(room);
  const total = explainParticipantTotal(room, room.selfParticipantId, money);
  const rows = pickRows(view, money, [room.selfParticipantId]);
  const held = rows.flatMap((row) => (row.held && row.icon ? [row.icon] : []));
  return (
    <div data-held={held.join(" ")} className="flex min-h-0 flex-1 flex-col">
      <AppHeader
        title={room.title}
        subtitle={boardSubtitle(view, people.labels) ?? "Toque no que é seu"}
        titleRef={titleRef}
      />
      <div data-scrolls="" className="min-h-0 flex-1 px-4 pt-2 pb-4">
        <ul
          aria-label="Itens"
          className={cn("isolate divide-y overflow-hidden rounded-2xl border bg-card", arriving && styles.arriving)}
        >
          {rows.map((row) => (
            <RoomRow key={row.key} row={row} people={people} selfId={room.selfParticipantId} picks={picks} />
          ))}
        </ul>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t bg-background px-4 pt-3 pb-5">
        <div className="min-w-0 grow-[999]">
          <p className="text-xs text-muted-foreground">Sua parte</p>
          <ExplainedAmount label="Sua parte" explanation={total} size="lg" />
        </div>
        <button
          type="button"
          data-tap="pronto"
          aria-pressed={done}
          onClick={onDone}
          className={cn(
            buttonVariants({ variant: done ? "outline" : "default" }),
            "h-12 grow px-5 text-base font-semibold",
            done &&
              "border-success/40 bg-success/5 text-success-text hover:border-success/70 hover:bg-success/5 hover:text-success-text dark:border-success/40 dark:bg-success/10 dark:hover:bg-success/15",
          )}
        >
          {done ? (
            <CircleCheck aria-hidden="true" className="size-5 fill-success text-background" strokeWidth={2.5} />
          ) : (
            <Check aria-hidden="true" className="size-5" strokeWidth={2.5} />
          )}
          Já escolhi tudo
        </button>
      </div>
    </div>
  );
}
