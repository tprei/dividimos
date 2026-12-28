import { avatarStyle } from "@/people/ui/user-avatar";
import type { PickTarget } from "@/rooms/domain/pick-line";
import type { PickRow, StripUnit } from "@/rooms/domain/pick-rows";
import type { TargetNames } from "@/rooms/ui/board/pick-names";
import { EmptyFace, RoomFace, RoomFaces } from "@/rooms/ui/board/room-faces";
import { MinusButton } from "@/rooms/ui/board/minus-button";
import type { RoomPeople } from "@/rooms/ui/board/use-room-people";
import { cn } from "@/shared/ui/cn";

type TallyRow = Extract<PickRow, { kind: "tally" }>;

interface TallyRowControlsProps {
  row: TallyRow;
  target: PickTarget;
  names: TargetNames;
  people: RoomPeople;
  readOnly: boolean;
  onTake: () => void;
}

export function TallyRowControls({ row, target, names, people, readOnly, onTake }: TallyRowControlsProps) {
  const { countLabel, canAdd, canTake } = row;
  if (readOnly) {
    if (countLabel === null) return null;
    const group = { faces: [{ participantId: target[0], marked: true }], everyone: false };
    return (
      <span aria-hidden="true" className="flex items-center gap-2 text-sm text-muted-foreground">
        {countLabel} ×
        <RoomFaces group={group} people={people} size="large" />
      </span>
    );
  }
  if (!canTake) return <EmptyFace className={cn(!canAdd && "opacity-40")} />;
  return (
    <>
      <MinusButton label={`Tirar 1 ${row.description}${names.remove}`} className="-mx-0.5" onClick={onTake} />
      {countLabel === null ? (
        <span className="w-2" />
      ) : (
        <span role="status" className="min-w-8 px-1.5 text-center text-lg font-bold tabular-nums">
          <span
            key={countLabel}
            className="inline-block animate-in duration-150 zoom-in-75 motion-reduce:animate-none"
          >
            {countLabel}
          </span>
        </span>
      )}
      <EmptyFace
        className={cn(
          "border-solid",
          canAdd ? "border-primary bg-primary text-primary-foreground" : "border-muted bg-muted text-foreground opacity-40",
        )}
      />
    </>
  );
}

function StripSlot({ id, unit, people }: { id: string; unit: StripUnit; people: RoomPeople }) {
  const { faces, hasFree } = unit;
  const spot = {
    "data-spot": id,
    "data-dot": hasFree ? "open" : "full",
    "data-holders": faces.map((face) => face.participantId).join(" "),
  };
  if (faces.length === 1 && !hasFree) {
    const [{ participantId, marked }] = faces;
    return (
      <span {...spot} className="flex size-5 rounded-full">
        <span data-face={participantId} className="flex">
          <RoomFace
            face={{ participantId, marked: false }}
            people={people}
            className={cn("size-5 text-2xs", marked && "ring-1 ring-primary")}
          />
        </span>
      </span>
    );
  }
  return (
    <span
      {...spot}
      className={cn(
        "flex size-5 overflow-hidden rounded-full",
        hasFree ? "border border-dashed border-muted-foreground/50" : "gap-px",
      )}
    >
      {faces.map(({ participantId }) => (
        <span key={participantId} data-face={participantId} style={avatarStyle(participantId)} className="flex-1" />
      ))}
      {hasFree && faces.length > 0 && <span className="flex-1" />}
    </span>
  );
}

export function TallyStrip({ row, people, showIcon }: { row: TallyRow; people: RoomPeople; showIcon: boolean }) {
  return (
    <div
      data-glide=""
      aria-hidden="true"
      className={cn("mt-1 flex flex-wrap gap-x-1 gap-y-1.5", showIcon && "min-[380px]:pl-8.5")}
    >
      {row.strip.map((unit, index) => (
        <StripSlot key={index} id={`${row.key}/${index}`} unit={unit} people={people} />
      ))}
    </div>
  );
}
