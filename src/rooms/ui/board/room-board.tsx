"use client";

import { CircleQuestionMark, Plus } from "lucide-react";
import { useMemo } from "react";
import type { PickTarget } from "@/rooms/domain/pick-line";
import { pickRows } from "@/rooms/domain/pick-rows";
import type { AssignmentItemShare, RecentRoomActivity, RoomItem, RoomView } from "@/rooms/domain/room";
import { boardSubtitle, GROUP_SENTENCE, pickSentence } from "@/rooms/domain/board-header";
import { roomActivityText } from "@/rooms/domain/room-activity-text";
import { lineItems, type RoomLine } from "@/rooms/domain/room-lines";
import { canEditRoom, canInviteToRoom } from "@/rooms/domain/room-policy";
import { projectRoomMoney } from "@/rooms/domain/room-preview";
import { BoardFooter } from "@/rooms/ui/board/board-footer";
import { useFaceFlights } from "@/rooms/ui/board/face-flights";
import { PeopleRail } from "@/rooms/ui/board/people-rail";
import { PickList, type PickNudge } from "@/rooms/ui/board/pick-list";
import { railPeople } from "@/rooms/ui/board/rail-people";
import { RoomRegistered } from "@/rooms/ui/board/room-ended";
import { RoomHostMenu } from "@/rooms/ui/board/room-host-menu";
import { RoomNotice, type RoomBoardNotice } from "@/rooms/ui/board/room-notice";
import { useRoomPeople } from "@/rooms/ui/board/use-room-people";
import { RoomShare } from "@/rooms/ui/share/room-share";
import type { RoomNumberCardProps } from "@/rooms/ui/share/room-number-card";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/ui/cn";
import { EmptyState } from "@/shared/ui/empty-state";
import { ScreenHeader } from "@/shared/ui/screen-header";

export interface RoomBoardPicks {
  target: PickTarget;
  togglePerson: (participantId: string) => void;
  toggleEveryone: () => void;
  repeatLineId: string | null;
  nudge: PickNudge;
  openGroupId: string | null;
  toggleGroup: (itemId: string) => void;
  pick: (line: RoomLine) => void;
  pickUnit: (line: RoomLine, item: RoomItem) => void;
  take: (line: RoomLine) => void;
  repeat: (line: RoomLine) => void;
  split: (item: RoomItem, shares: AssignmentItemShare[]) => void;
  level: (itemId: string) => void;
  endSplit: () => void;
  undo: (() => void) | null;
  dividing: boolean;
  divideRest: () => Promise<void>;
}

export interface RoomBoardProps {
  view: RoomView;
  connected: boolean;
  saveStalled: boolean;
  joinUrl: string | null;
  joinNumber: RoomNumberCardProps;
  picks: RoomBoardPicks;
  activity: RecentRoomActivity | null;
  notice: RoomBoardNotice | null;
  removingIds: readonly string[];
  rotatingInvite: boolean;
  inviteOpen: boolean;
  inviteError: string | null;
  closePending: boolean;
  cancelPending: boolean;
  donePending: boolean;
  onInviteOpenChange: (open: boolean) => void;
  onRotateInvite: () => void;
  onRemoveParticipant: (participantId: string) => Promise<void>;
  onBack: (() => void) | undefined;
  onReview: (() => void) | undefined;
  onDoneChange: (done: boolean) => void;
  onClose: () => void;
  onCancel: () => Promise<void>;
  onCreateBill: () => void;
  onShowGuide: () => void;
}

const RAIL_BESIDE_FOOTER =
  "landscape:compact:flex landscape:compact:border-t landscape:compact:bg-background landscape:compact:pr-[env(safe-area-inset-right)] landscape:compact:pl-[env(safe-area-inset-left)] landscape:compact:*:border-t-0 landscape:compact:[&>footer]:flex landscape:compact:[&>footer]:items-center landscape:compact:[&>footer]:border-l landscape:compact:[&>section]:min-w-0 landscape:compact:[&>section]:grow";

function HostActions({ props, alone }: { props: RoomBoardProps; alone: boolean }) {
  const { view, connected, picks } = props;
  const { room } = view;
  return (
    <div className="flex items-center gap-1">
      <RoomShare
        roomTitle={room.title}
        totalCents={room.totalCents}
        selfParticipantId={room.selfParticipantId}
        primary={alone}
        url={props.joinUrl}
        number={props.joinNumber}
        open={props.inviteOpen}
        onOpenChange={props.onInviteOpenChange}
        rotating={props.rotatingInvite}
        rotationDisabled={!connected}
        errorMessage={props.inviteError}
        onRotate={props.onRotateInvite}
        latestActivity={props.activity}
        participants={room.participants}
        items={room.items}
        connected={connected}
      />
      <RoomHostMenu
        disabled={
          !connected || props.closePending || props.cancelPending || picks.dividing || props.removingIds.length > 0
        }
        onShowGuide={props.onShowGuide}
        onCancel={props.onCancel}
      />
    </div>
  );
}

function headerAction(props: RoomBoardProps, active: boolean, alone: boolean) {
  if (canInviteToRoom(props.view)) return <HostActions props={props} alone={alone} />;
  if (!active || props.view.role === "host") return undefined;
  return (
    <Button type="button" variant="ghost" size="icon" aria-label="Como funciona" onClick={props.onShowGuide}>
      <CircleQuestionMark aria-hidden="true" className="size-5" />
    </Button>
  );
}

export function RoomBoard(props: RoomBoardProps) {
  const { view, connected, saveStalled, picks, activity, notice } = props;
  const { room, role } = view;
  const people = useRoomPeople(room);
  const money = useMemo(() => {
    const projection = projectRoomMoney(room);
    return projection.ok ? projection.value : null;
  }, [room]);
  const { target, openGroupId } = picks;
  const rows = useMemo(
    () => (money ? pickRows(view, money, target, openGroupId) : []),
    [money, target, openGroupId, view],
  );
  const { attachBoard, attachLayer, follow, followBack, whenLanded } = useFaceFlights();
  const fly = (line: RoomLine, act: () => void) => follow(lineItems(line)[0].id, target, act);
  const rowOf = (itemId: string) => rows.find(({ line }) => lineItems(line).some(({ id }) => id === itemId));
  const light = (changed: PickTarget, act: () => void) => {
    const openRow = openGroupId === null ? undefined : rowOf(openGroupId);
    if (openRow) follow(openRow.key, changed, act);
    else if (picks.repeatLineId === null) act();
    else follow(picks.repeatLineId, [], act);
  };
  const { undo } = picks;
  const onUndo = undo && (() => followBack(undo));

  const accessRemoved = role === "participant" && !people.byId.has(room.selfParticipantId);
  const active = !accessRemoved && (room.status === "open" || room.status === "closed");
  const alone = people.active.length === 1;

  return (
    <div
      ref={attachBoard}
      data-room=""
      className="flex min-h-full flex-col bg-background [&>header]:mx-auto [&>header]:w-full [&>header]:max-w-lg md:[&>header]:max-w-2xl [&>header_h1]:whitespace-normal"
    >
      <ScreenHeader
        title={room.title}
        subtitle={boardSubtitle(view, people.labels)}
        back={props.onBack !== undefined}
        onBack={props.onBack}
        action={headerAction(props, active, alone)}
      />
      <p className="sr-only" aria-live={props.inviteOpen ? "off" : "polite"}>
        {activity && roomActivityText(activity, room.participants, room.items, room.selfParticipantId)}
      </p>
      <main className="mx-auto w-full max-w-lg flex-1 px-4 pt-2 pb-4 md:max-w-2xl">
        {accessRemoved && (
          <EmptyState
            miniature="cadeira"
            title="Seu acesso foi removido"
            description="Suas escolhas foram liberadas. Pra voltar, peça um link novo a quem criou a sala."
          />
        )}
        {room.status === "cancelled" && (
          <EmptyState
            miniature="cadeira"
            title="Sala cancelada"
            description="Nenhuma conta foi registrada por ela."
            actionLabel="Nova conta"
            actionIcon={Plus}
            onAction={props.onCreateBill}
          />
        )}
        {room.status === "finalized" && <RoomRegistered />}
        {active && !money && (
          <p role="alert" className="text-sm text-destructive-text">
            Não foi possível calcular a divisão.
          </p>
        )}
        {active && money && (
          <PickList
            rows={rows}
            people={people}
            target={target}
            selfId={room.selfParticipantId}
            readOnly={!canEditRoom(view)}
            isHost={role === "host"}
            repeatLineId={role === "host" ? picks.repeatLineId : null}
            nudge={picks.nudge}
            onPick={(line) => fly(line, () => picks.pick(line))}
            onPickUnit={(line, item) => fly(line, () => picks.pickUnit(line, item))}
            onTake={(line) => fly(line, () => picks.take(line))}
            onRepeat={(line) => fly(line, () => picks.repeat(line))}
            onToggleGroup={(itemId) => follow(rowOf(itemId)?.key ?? itemId, [], () => picks.toggleGroup(itemId))}
            onSplit={picks.split}
            onSplitEnd={picks.endSplit}
            onLevel={picks.level}
          />
        )}
      </main>
      {active && (
        <div data-room-bar="" className="sticky bottom-0 z-20">
          {(saveStalled || !connected) && (
            <div className="mx-auto max-w-lg px-4 pb-2 md:max-w-2xl">
              <p role="status" className="rounded-xl border bg-muted px-4 py-3 text-sm">
                {saveStalled ? "Sem conexão. Suas escolhas serão salvas quando voltar." : "Reconectando…"}
              </p>
            </div>
          )}
          {notice && (
            <div className="mx-auto max-w-lg px-4 pb-2 md:max-w-2xl">
              <RoomNotice key={notice.id} {...notice} />
            </div>
          )}
          {money && (
            <div className={cn(role === "host" && RAIL_BESIDE_FOOTER)}>
              {role === "host" && (
                <PeopleRail
                  people={railPeople(room, money, people, props.removingIds)}
                  faces={people}
                  target={target}
                  sentence={openGroupId === null ? pickSentence(room, target, people.labels) : GROUP_SENTENCE}
                  openGroupId={openGroupId}
                  nudges={picks.nudge.lineId === null ? picks.nudge.count : 0}
                  onUndo={onUndo}
                  onToggle={(participantId) => light([participantId], () => picks.togglePerson(participantId))}
                  onToggleEveryone={() =>
                    light(
                      people.active.map(({ id }) => id),
                      picks.toggleEveryone,
                    )
                  }
                  onRemove={(participantId) => void props.onRemoveParticipant(participantId)}
                  whenLanded={whenLanded}
                />
              )}
              <BoardFooter
                view={view}
                money={money}
                people={people}
                alone={alone}
                closePending={props.closePending}
                donePending={props.donePending}
                dividing={picks.dividing}
                onUndo={onUndo}
                onDivideRest={() => void picks.divideRest()}
                onReview={props.onReview}
                onClose={props.onClose}
                onDoneChange={props.onDoneChange}
                whenLanded={whenLanded}
              />
            </div>
          )}
        </div>
      )}
      <div
        ref={attachLayer}
        aria-hidden="true"
        className="pointer-events-none fixed top-0 left-0 z-30 [--pill:var(--card)]"
      />
    </div>
  );
}
