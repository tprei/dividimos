import type { PickTarget } from "@/rooms/domain/old-board/pick-line";
import type { PickRow } from "@/rooms/domain/old-board/pick-rows";
import { EmptyFace, EveryoneFace, RoomFace, RoomFaces } from "@/rooms/ui/old-board/room-faces";
import { StepButton } from "@/rooms/ui/old-board/step-button";
import type { RoomPeople } from "@/rooms/ui/board/use-room-people";
import { cn } from "@/shared/ui/cn";

type TallyRow = Extract<PickRow, { kind: "tally" }>;

interface TallyRowControlsProps {
  row: TallyRow;
  target: PickTarget;
  people: RoomPeople;
  suffix: string;
  readOnly: boolean;
  onStep: (step: 1 | -1) => void;
}

export function TallyRowControls({ row, target, people, suffix, readOnly, onStep }: TallyRowControlsProps) {
  const { countLabel, canAdd } = row;
  if (target.kind === "person" && countLabel !== null) {
    if (readOnly) {
      const group = { faces: [{ participantId: target.participantId, marked: true }], everyone: false };
      return (
        <span aria-hidden="true" className="flex items-center gap-2 text-sm text-muted-foreground">
          {countLabel} ×
          <RoomFaces group={group} people={people} size="row" />
        </span>
      );
    }
    return (
      <>
        <StepButton
          kind="minus"
          label={`Tirar 1 ${row.description}${suffix}`}
          className="-mx-0.5"
          onClick={() => onStep(-1)}
        />
        <span role="status" className="min-w-8 px-1.5 text-center text-lg font-bold tabular-nums">
          <span
            key={countLabel}
            className="inline-block animate-in duration-150 zoom-in-75 motion-reduce:animate-none"
          >
            {countLabel}
          </span>
        </span>
        <EmptyFace
          className={cn(
            "border-solid",
            canAdd ? "border-primary bg-primary text-primary-foreground" : "border-muted bg-muted text-foreground opacity-40",
          )}
        />
      </>
    );
  }
  if (readOnly) return null;
  if (row.action === "remove") return <EveryoneFace className="ring-2 ring-primary" />;
  return <EmptyFace className={cn(!canAdd && "opacity-40")} />;
}

export function TallyStrip({ row, people, showIcon }: { row: TallyRow; people: RoomPeople; showIcon: boolean }) {
  return (
    <div
      aria-hidden="true"
      className={cn("pointer-events-none -mt-1 flex flex-wrap gap-1.5 pr-3.5 pb-3", showIcon ? "pl-12.5" : "pl-3.5")}
    >
      {row.strip.map((face, index) => {
        const nth = index - row.strip.findIndex(({ participantId }) => participantId === face.participantId);
        return (
          <RoomFace key={`${face.participantId}-${nth}`} face={face} people={people} className="size-5 text-2xs" />
        );
      })}
      {Array.from({ length: row.freeSlots }, (_, index) => (
        <span key={index} className="size-5 rounded-full border border-dashed border-muted-foreground/50" />
      ))}
    </div>
  );
}
