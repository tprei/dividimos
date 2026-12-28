"use client";

import { Plus } from "lucide-react";
import { useMemo } from "react";
import type { PickTarget } from "@/rooms/domain/old-board/pick-line";
import { pickRows } from "@/rooms/domain/old-board/pick-rows";
import type { AssignmentItemShare, RecentRoomActivity, RoomItem, RoomView } from "@/rooms/domain/room";
import { boardSubtitle } from "@/rooms/domain/old-board/board-header";
import { roomActivityText } from "@/rooms/domain/room-activity-text";
import type { RoomLine } from "@/rooms/domain/room-lines";
import { canEditRoom, canInviteToRoom } from "@/rooms/domain/room-policy";
import { explainParticipantTotal, projectRoomMoney, type RoomMoneyProjection } from "@/rooms/domain/room-preview";
import { BoardFooter } from "@/rooms/ui/old-board/board-footer";
import { PeopleRail, type RailPerson } from "@/rooms/ui/old-board/people-rail";
import { PickList } from "@/rooms/ui/old-board/pick-list";
import { RoomRegistered } from "@/rooms/ui/board/room-ended";
import { RoomHostMenu } from "@/rooms/ui/old-board/room-host-menu";
import { RoomNotice, type RoomBoardNotice } from "@/rooms/ui/old-board/room-notice";
import { useRoomPeople, type RoomPeople } from "@/rooms/ui/board/use-room-people";
import { RoomShare } from "@/rooms/ui/share/room-share";
import { EmptyState } from "@/shared/ui/empty-state";
import { ScreenHeader } from "@/shared/ui/screen-header";

export interface RoomBoardPicks {
  target: PickTarget;
  setTarget: (target: PickTarget) => void;
  openSplitId: string | null;
  splitSaved: boolean;
  toggleSplit: (itemId: string) => void;
  pick: (line: RoomLine) => void;
  pickUnit: (item: RoomItem) => void;
  step: (item: RoomItem, step: 1 | -1) => void;
  split: (item: RoomItem, shares: AssignmentItemShare[]) => void;
  level: (itemId: string) => void;
  dividing: boolean;
  divideRest: () => Promise<void>;
}

export interface RoomBoardProps {
  view: RoomView;
  connected: boolean;
  saveStalled: boolean;
  joinUrl: string | null;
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
}

function railPeople(
  { view, removingIds }: RoomBoardProps,
  money: RoomMoneyProjection,
  people: RoomPeople,
): RailPerson[] {
  const { room } = view;
  return people.active.map((person) => ({
    id: person.id,
    label: people.labels.get(person.id) ?? person.displayName,
    cents: money.byParticipant[person.id].withFeeCents,
    done: person.done,
    explanation: explainParticipantTotal(room, person.id, money),
    removable: room.status === "open" && person.id !== room.selfParticipantId,
    removing: removingIds.includes(person.id),
  }));
}

function HeaderActions({ props, alone }: { props: RoomBoardProps; alone: boolean }) {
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
        disabled={!connected || props.closePending || props.cancelPending || picks.dividing || props.removingIds.length > 0}
        onCancel={props.onCancel}
      />
    </div>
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
  const rows = useMemo(() => (money ? pickRows(view, money, picks.target) : []), [money, picks.target, view]);

  const accessRemoved = role === "participant" && !people.byId.has(room.selfParticipantId);
  const active = !accessRemoved && (room.status === "open" || room.status === "closed");
  const alone = people.active.length === 1;

  return (
    <div className="flex min-h-full flex-col bg-background [&>header]:mx-auto [&>header]:w-full [&>header]:max-w-lg md:[&>header]:max-w-2xl [&>header_h1]:whitespace-normal">
      <ScreenHeader
        title={room.title}
        subtitle={boardSubtitle(view, picks.target, people.labels)}
        back={props.onBack !== undefined}
        onBack={props.onBack}
        action={canInviteToRoom(view) ? <HeaderActions props={props} alone={alone} /> : undefined}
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
        {active && !money && <p role="alert" className="text-sm text-destructive-text">Não foi possível calcular a divisão.</p>}
        {active && money && (
          <PickList
            rows={rows}
            people={people}
            target={picks.target}
            selfId={room.selfParticipantId}
            readOnly={!canEditRoom(view)}
            openSplitId={picks.openSplitId}
            splitSaved={picks.splitSaved}
            onPick={picks.pick}
            onPickUnit={picks.pickUnit}
            onStep={picks.step}
            onToggleSplit={picks.toggleSplit}
            onSplit={picks.split}
            onLevel={picks.level}
          />
        )}
      </main>
      {active && (
        <div className="sticky bottom-0 z-20">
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
          {money && role === "host" && (
            <PeopleRail
              people={railPeople(props, money, people)}
              faces={people}
              target={picks.target}
              showEveryone={!alone}
              onTarget={picks.setTarget}
              onRemove={(participantId) => void props.onRemoveParticipant(participantId)}
            />
          )}
          {money && (
            <BoardFooter
              view={view}
              money={money}
              alone={alone}
              closePending={props.closePending}
              donePending={props.donePending}
              dividing={picks.dividing}
              onDivideRest={() => void picks.divideRest()}
              onReview={props.onReview}
              onClose={props.onClose}
              onDoneChange={props.onDoneChange}
            />
          )}
        </div>
      )}
    </div>
  );
}
