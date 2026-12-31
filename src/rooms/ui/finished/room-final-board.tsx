import { isItemIcon } from "@/expenses/domain/item-icons";
import { ItemIcon } from "@/expenses/ui/item-icon";
import type { AssignmentBillBreakdown, RoomBillIndex } from "@/rooms/domain/room";
import type { RoomPlace } from "@/rooms/domain/room-destination";
import { RoomParticipantAvatar } from "@/rooms/ui/board/room-participant-avatar";
import { JoiningAvatar } from "@/rooms/ui/review/joining-avatar";
import { cn } from "@/shared/ui/cn";
import { Money } from "@/shared/ui/money";

export interface RoomFinalBoardProps {
  bill: AssignmentBillBreakdown;
  /** Keeps each face as it was in the room. Whoever came in by an edit of the bill has no place there. */
  seats: readonly RoomBillIndex[];
  selfParticipantIndex?: number | null;
  joining?: { participantIndexes: ReadonlySet<number>; place: RoomPlace; text: string } | null;
}

export function RoomFinalBoard({ bill, seats, selfParticipantIndex = null, joining = null }: RoomFinalBoardProps) {
  const faceIds = new Map(seats.map(({ roomParticipantId, index }) => [index, roomParticipantId]));
  return (
    <section aria-label="Por pessoa">
      <ul className="divide-y overflow-hidden rounded-2xl border bg-card">
        {bill.participants.map((participant) => {
          const index = participant.participantIndex;
          const items = (bill.itemAssignments ?? [])
            .filter((assignment) => assignment.participantIndex === index)
            .map((assignment) => ({ ...assignment, item: bill.items[assignment.itemIndex] }));
          const showItemIcons = items.some(({ item }) => isItemIcon(item?.icon));
          const isSelf = index === selfParticipantIndex;
          const faceId = faceIds.get(index) ?? String(index);
          return (
            <li key={index} className={cn("px-4 py-3", isSelf && "bg-primary/10")}>
              <div className="flex min-h-8 items-center gap-3">
                {joining?.participantIndexes.has(index) ? (
                  <JoiningAvatar
                    id={faceId}
                    name={participant.displayName}
                    avatarUrl={participant.avatarUrl}
                    place={joining.place}
                    text={joining.text}
                  />
                ) : (
                  <RoomParticipantAvatar id={faceId} person={participant} size="sm" />
                )}
                <p
                  title={participant.displayName}
                  className="min-w-0 flex-1 text-base leading-5 font-semibold wrap-anywhere"
                >
                  {isSelf ? "Você" : participant.displayName}
                </p>
                <Money cents={bill.shares[index]} className="shrink-0 text-base font-semibold" />
              </div>
              {bill.itemAssignments !== null && (
                <ul className="mt-1 ml-11 text-sm leading-5 text-muted-foreground">
                  {items.length === 0 && <li>Sem itens</li>}
                  {items.map(({ itemIndex, amountCents, item }) => (
                    <li
                      key={itemIndex}
                      className={cn(
                        "flex justify-between gap-3 py-0.5",
                        showItemIcons ? "items-center" : "items-baseline",
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-2 wrap-anywhere">
                        {showItemIcons && <ItemIcon icon={item?.icon} size="sm" />}
                        <span className="min-w-0">{item?.description ?? "Item"}</span>
                      </span>
                      <Money cents={amountCents} className="shrink-0" />
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
      {bill.itemAssignments === null && (
        <p className="mt-2 text-sm text-muted-foreground">Os itens de cada pessoa não estão disponíveis.</p>
      )}
    </section>
  );
}
