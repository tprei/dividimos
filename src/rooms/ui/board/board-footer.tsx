import { ComputedAmount } from "@/expenses/ui/division/computed-amount";
import { OWN_SENTENCE } from "@/rooms/domain/board-header";
import type { RoomSnapshot, RoomView } from "@/rooms/domain/room";
import { unownedCents } from "@/rooms/domain/pick-rows";
import { roomLeftoverItems } from "@/rooms/domain/room-leftovers";
import { activeParticipants } from "@/rooms/domain/room-snapshot";
import { explainParticipantTotal, type RoomMoneyProjection } from "@/rooms/domain/room-preview";
import { BarSentence } from "@/rooms/ui/board/bar-sentence";
import { RoomDoneToggle } from "@/rooms/ui/board/room-done-toggle";
import { LIT_RING, RoomFace } from "@/rooms/ui/board/room-faces";
import { RoomFooter, roomFooterActionClass } from "@/rooms/ui/board/room-footer";
import { useLandedCents } from "@/rooms/ui/board/use-landed-cents";
import type { RoomPeople } from "@/rooms/ui/board/use-room-people";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/ui/cn";
import { Money } from "@/shared/ui/money";

interface BoardFooterProps {
  view: RoomView;
  money: RoomMoneyProjection;
  people: RoomPeople;
  alone: boolean;
  closePending: boolean;
  donePending: boolean;
  dividing: boolean;
  onUndo: (() => void) | null;
  onDivideRest: () => void;
  onReview: (() => void) | undefined;
  onClose: () => void;
  onDoneChange: (done: boolean) => void;
  whenLanded: () => Promise<unknown>;
}

function Summary({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <p className="text-xs text-muted-foreground">{label}</p>
      {children}
    </>
  );
}

function hostAction({
  view,
  alone,
  allOwned,
  closePending,
  dividing,
  onDivideRest,
  onReview,
  onClose,
}: Omit<BoardFooterProps, "money" | "people" | "donePending" | "onUndo" | "onDoneChange" | "whenLanded"> & {
  allOwned: boolean;
}) {
  if (!allOwned) {
    if (alone) return undefined;
    return (
      <Button
        type="button"
        variant="outline"
        className={roomFooterActionClass}
        disabled={closePending}
        pending={dividing}
        pendingLabel="Dividindo…"
        onClick={onDivideRest}
      >
        Dividir o resto por {activeParticipants(view.room).length}
      </Button>
    );
  }
  if (view.room.status === "closed") {
    return (
      <Button type="button" className={roomFooterActionClass} disabled={dividing || !onReview} onClick={onReview}>
        Voltar à revisão
      </Button>
    );
  }
  return (
    <Button
      type="button"
      variant={alone ? "outline" : "default"}
      className={roomFooterActionClass}
      disabled={dividing}
      pending={closePending}
      pendingLabel="Fechando…"
      onClick={onClose}
    >
      Fechar conta
    </Button>
  );
}

function OwnPart({
  room,
  money,
  people,
  whenLanded,
}: Pick<BoardFooterProps, "money" | "people" | "whenLanded"> & { room: RoomSnapshot }) {
  const total = explainParticipantTotal(room, room.selfParticipantId, money);
  const cents = useLandedCents(total.resultCents, whenLanded);
  const lit = room.status === "open";
  const isGuest = people.byId.get(room.selfParticipantId)?.isGuest === true;
  return (
    <div className="flex items-center gap-2.5">
      <span data-rail-window="" aria-hidden="true" className="-ml-1.25 flex shrink-0 p-1.25">
        <span className={cn("flex rounded-full", lit && !isGuest && LIT_RING)}>
          <span data-rail-face={room.selfParticipantId} className="flex">
            <RoomFace
              face={{ participantId: room.selfParticipantId, marked: lit }}
              people={people}
              markClass=""
              className={cn("size-10 animate-none", lit && isGuest && "-m-1.25 size-12.5")}
            />
          </span>
        </span>
      </span>
      <div className="min-w-0">
        <Summary label="Sua parte">
          <ComputedAmount size="lg" cents={cents} explanation={total} label="Sua parte" />
        </Summary>
      </div>
    </div>
  );
}

export function BoardFooter(props: BoardFooterProps) {
  const { view, money, people, donePending, onUndo, onDoneChange, whenLanded } = props;
  const { room } = view;

  if (view.role === "participant") {
    const open = room.status === "open";
    const done = room.participants.find(({ id }) => id === room.selfParticipantId)?.done === true;
    return (
      <RoomFooter
        sentence={open && !done && <BarSentence sentence={OWN_SENTENCE} onUndo={onUndo} />}
        summary={<OwnPart room={room} money={money} people={people} whenLanded={whenLanded} />}
        action={
          open && <RoomDoneToggle done={done} disabled={false} pending={donePending} onDoneChange={onDoneChange} />
        }
      />
    );
  }

  const allOwned = roomLeftoverItems(room).length === 0;
  return (
    <RoomFooter
      summary={
        <Summary label={allOwned ? "Total" : "Sem dono"}>
          <Money cents={allOwned ? money.totalCents : unownedCents(money)} size="lg" />
        </Summary>
      }
      action={hostAction({ ...props, allOwned })}
    />
  );
}
