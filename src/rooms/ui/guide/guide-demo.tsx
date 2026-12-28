"use client";

import { pickSentence } from "@/rooms/domain/board-header";
import { pickRows } from "@/rooms/domain/pick-rows";
import { projectRoomMoney } from "@/rooms/domain/room-preview";
import { BoardFooter } from "@/rooms/ui/board/board-footer";
import { useFaceFlights } from "@/rooms/ui/board/face-flights";
import { PeopleRail } from "@/rooms/ui/board/people-rail";
import { PickList } from "@/rooms/ui/board/pick-list";
import { railPeople } from "@/rooms/ui/board/rail-people";
import { useRoomPeople } from "@/rooms/ui/board/use-room-people";
import { GuideFinger } from "@/rooms/ui/guide/guide-finger";
import type { GuideRoom } from "@/rooms/ui/guide/guide-room";
import type { GuideSlide } from "@/rooms/ui/guide/guide-slides";
import { useGuidePlay } from "@/rooms/ui/guide/use-guide-play";
import { RoomShare } from "@/rooms/ui/share/room-share";
import { cn } from "@/shared/ui/cn";
import { ScreenHeader } from "@/shared/ui/screen-header";

const nothing = () => undefined;

interface GuideBoardProps {
  current: GuideRoom;
  invites: boolean;
  bar: boolean;
  whenLanded: () => Promise<unknown>;
}

function GuideBoard({ current, invites, bar, whenLanded }: GuideBoardProps) {
  const { view, target, openGroupId } = current;
  const { room } = view;
  const people = useRoomPeople(room);
  const money = projectRoomMoney(room);
  if (!money.ok) return null;
  const isHost = view.role === "host";
  const alone = people.active.length === 1;
  return (
    <>
      {invites && (
        <ScreenHeader
          title={room.title}
          action={
            <RoomShare
              url={null}
              open={false}
              onOpenChange={nothing}
              selfParticipantId={room.selfParticipantId}
              primary={alone}
              rotating={false}
              rotationDisabled
              errorMessage={null}
              onRotate={nothing}
            />
          }
        />
      )}
      <div className={cn("min-h-0 flex-1 overflow-hidden px-3 pb-3", invites ? "pt-1" : "pt-3")}>
        <PickList
          rows={pickRows(view, money.value, target, openGroupId)}
          people={people}
          target={target}
          selfId={room.selfParticipantId}
          readOnly={false}
          isHost={isHost}
          repeatLineId={null}
          nudge={{ lineId: null, count: 0 }}
          onPick={nothing}
          onPickUnit={nothing}
          onTake={nothing}
          onRepeat={nothing}
          onToggleGroup={nothing}
          onSplit={nothing}
          onSplitEnd={nothing}
          onLevel={nothing}
        />
      </div>
      {bar && isHost && (
        <PeopleRail
          people={railPeople(room, money.value, people)}
          faces={people}
          target={target}
          sentence={pickSentence(room, target, people.labels)}
          openGroupId={openGroupId}
          nudges={0}
          onUndo={null}
          onToggle={nothing}
          onToggleEveryone={nothing}
          onRemove={nothing}
          whenLanded={whenLanded}
        />
      )}
      {bar && !isHost && (
        <BoardFooter
          view={view}
          money={money.value}
          people={people}
          alone={alone}
          closePending={false}
          donePending={false}
          dividing={false}
          onUndo={null}
          onDivideRest={nothing}
          onReview={undefined}
          onClose={nothing}
          onDoneChange={nothing}
          whenLanded={whenLanded}
        />
      )}
    </>
  );
}

export function GuideDemo({ slide, playing }: { slide: GuideSlide; playing: boolean }) {
  const { attachBoard, attachLayer, follow, whenLanded } = useFaceFlights();
  const { room, faded, stage, finger } = useGuidePlay({ slide, playing, follow });
  return (
    <div
      ref={stage}
      inert
      aria-hidden="true"
      className="relative isolate h-104 min-h-0 w-full max-w-sm shrink text-left landscape:compact:h-full landscape:compact:justify-self-center"
    >
      <div className="h-full overflow-hidden rounded-3xl border bg-background">
        <div
          ref={attachBoard}
          className={cn("flex h-full flex-col transition-opacity duration-200 [&_footer]:px-3", faded && "opacity-0")}
        >
          <GuideBoard current={room} invites={slide.invites === true} bar={slide.bar} whenLanded={whenLanded} />
        </div>
      </div>
      <div ref={attachLayer} className="pointer-events-none absolute top-0 left-0 z-30 [--pill:var(--card)]" />
      <GuideFinger ref={finger} />
    </div>
  );
}
