import { ComputedAmount } from "@/expenses/ui/division/computed-amount";
import type { RoomView } from "@/rooms/domain/room";
import { unownedCents } from "@/rooms/domain/old-board/pick-rows";
import { roomLeftoverItems } from "@/rooms/domain/room-leftovers";
import { activeParticipants } from "@/rooms/domain/room-snapshot";
import { explainParticipantTotal, type RoomMoneyProjection } from "@/rooms/domain/room-preview";
import { RoomDoneToggle } from "@/rooms/ui/board/room-done-toggle";
import { RoomFooter, roomFooterActionClass } from "@/rooms/ui/board/room-footer";
import { Button } from "@/shared/ui/button";
import { Money } from "@/shared/ui/money";

interface BoardFooterProps {
  view: RoomView;
  money: RoomMoneyProjection;
  alone: boolean;
  closePending: boolean;
  donePending: boolean;
  dividing: boolean;
  onDivideRest: () => void;
  onReview: (() => void) | undefined;
  onClose: () => void;
  onDoneChange: (done: boolean) => void;
}

function Summary({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <p className="text-xs text-muted-foreground">{label}</p>
      {children}
    </>
  );
}

function hostAction({ view, alone, allOwned, closePending, dividing, onDivideRest, onReview, onClose }: Omit<BoardFooterProps, "money" | "donePending" | "onDoneChange"> & { allOwned: boolean }) {
  if (!allOwned) {
    if (alone) return undefined;
    return (
      <Button type="button" variant="outline" className={roomFooterActionClass} disabled={closePending} pending={dividing} pendingLabel="Dividindo…" onClick={onDivideRest}>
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
    <Button type="button" variant={alone ? "outline" : "default"} className={roomFooterActionClass} disabled={dividing} pending={closePending} pendingLabel="Fechando…" onClick={onClose}>
      Fechar conta
    </Button>
  );
}

export function BoardFooter(props: BoardFooterProps) {
  const { view, money, donePending, onDoneChange } = props;
  const { room } = view;

  if (view.role === "participant") {
    const total = explainParticipantTotal(room, room.selfParticipantId, money);
    const self = room.participants.find(({ id }) => id === room.selfParticipantId);
    return (
      <RoomFooter
        summary={<Summary label="Sua parte"><ComputedAmount size="lg" cents={total.resultCents} explanation={total} label="Sua parte" /></Summary>}
        action={room.status === "open" ? <RoomDoneToggle done={self?.done === true} disabled={false} pending={donePending} onDoneChange={onDoneChange} /> : undefined}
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
