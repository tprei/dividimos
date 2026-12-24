"use client";

import { useId, useMemo } from "react";
import type { ClaimMode } from "@/expenses/domain/claim-mode";
import { boardRows } from "@/rooms/domain/board-rows";
import type { AssignmentItemShare, RecentRoomActivity, RoomView } from "@/rooms/domain/room";
import { canEditRoom, canInviteToRoom } from "@/rooms/domain/room-policy";
import { peopleLabel, projectRoomMoney } from "@/rooms/domain/room-preview";
import { BoardFooter } from "@/rooms/ui/board/board-footer";
import { BoardItems } from "@/rooms/ui/board/board-items";
import { RoomActivity } from "@/rooms/ui/board/room-activity";
import { RoomAccessRemoved, RoomCancelled, RoomRegistered } from "@/rooms/ui/board/room-ended";
import { RoomHostMenu } from "@/rooms/ui/board/room-host-controls";
import type { RoomBoardNotice } from "@/rooms/ui/board/room-notice";
import { RoomProgress } from "@/rooms/ui/board/room-progress";
import { RoomRoster } from "@/rooms/ui/board/room-roster";
import { useBoardEditing } from "@/rooms/ui/board/use-board-editing";
import { useRoomPeople } from "@/rooms/ui/board/use-room-people";
import { RoomFinishedStrip } from "@/rooms/ui/finished/room-finished-strip";
import { RoomShare } from "@/rooms/ui/share/room-share";
import { ScreenHeader } from "@/shared/ui/screen-header";

export interface RoomBoardProps {
  view: RoomView;
  connected: boolean;
  joinUrl: string | null;
  pendingItemIds: string[];
  claimError: { itemId: string; participantId: string; message: string } | null;
  splitError: { itemId: string; message: string } | null;
  activity?: RecentRoomActivity | null;
  notice?: RoomBoardNotice | null;
  pendingParticipantIds?: string[];
  rotatingInvite?: boolean;
  inviteOpen: boolean;
  onInviteOpenChange: (open: boolean) => void;
  inviteError: string | null;
  closePending?: boolean;
  cancelPending?: boolean;
  donePending?: boolean;
  onBack?: () => void;
  onReview?: () => void;
  onReviewLeftovers: () => void;
  onDoneChange: (done: boolean) => void;
  onClaim: (
    itemId: string,
    participantId: string,
    ticks: number,
    expectedItemRevision?: number,
  ) => Promise<boolean>;
  onShareMember: (itemId: string, participantId: string, member: boolean) => void;
  onSwitchSplitMode: (
    itemId: string,
    splitMode: ClaimMode,
    expectedItemRevision: number,
  ) => Promise<boolean>;
  onSplit: (
    itemId: string,
    shares: AssignmentItemShare[],
    expectedItemRevision: number,
  ) => Promise<boolean>;
  onDismissSplitError: () => void;
  onRotateInvite: () => void;
  onRemoveParticipant: (participantId: string) => Promise<void>;
  onClose: () => void;
  onCancel: () => Promise<void>;
  onCreateBill: () => void;
}

export function RoomBoard(props: RoomBoardProps) {
  const { view, connected, pendingItemIds, activity = null, inviteOpen, onBack } = props;
  const { room, role } = view;
  const { selfParticipantId, status } = room;
  const boardId = useId();
  const people = useRoomPeople(room);
  const money = useMemo(() => {
    const projection = projectRoomMoney(room);
    return projection.ok ? projection.value : null;
  }, [room]);
  const rows = useMemo(() => boardRows(room, people.active, money), [money, people, room]);
  const editing = useBoardEditing({
    boardId,
    items: room.items,
    pendingItemIds,
    splitError: props.splitError,
    onDismissSplitError: props.onDismissSplitError,
    onSwitchSplitMode: props.onSwitchSplitMode,
    onSplit: props.onSplit,
  });

  const accessRemoved = role === "participant" && !people.byId.has(selfParticipantId);
  const active = !accessRemoved && (status === "open" || status === "closed");
  const editable = connected && !accessRemoved && canEditRoom(view);
  const hostControlsDisabled =
    !connected ||
    pendingItemIds.length > 0 ||
    (props.pendingParticipantIds ?? []).length > 0 ||
    props.closePending === true ||
    props.cancelPending === true;
  const guests = people.active.filter((participant) => participant.id !== selfParticipantId);
  const rosterCount = peopleLabel(people.active.length);

  return (
    <div className="flex min-h-full flex-col bg-background [&>header]:mx-auto [&>header]:w-full [&>header]:max-w-lg md:[&>header]:max-w-2xl [&>header_h1]:whitespace-normal">
      <ScreenHeader
        title={role === "host" ? room.title : "O que você consumiu?"}
        subtitle={role === "host" ? `Sala ${status === "open" ? "aberta" : "fechada"}, ${rosterCount}` : `${room.title}, ${rosterCount} na sala`}
        back={role === "host"}
        onBack={onBack ? () => void editing.leave(onBack) : undefined}
        action={
          canInviteToRoom(view) ? (
            <div className="flex items-center">
              <RoomShare
                roomTitle={room.title}
                totalCents={room.totalCents}
                url={props.joinUrl}
                open={inviteOpen}
                onOpenChange={props.onInviteOpenChange}
                rotating={props.rotatingInvite ?? false}
                rotationDisabled={!connected}
                errorMessage={props.inviteError}
                onRotate={props.onRotateInvite}
                latestActivity={activity}
                participants={room.participants}
                items={room.items}
                connected={connected}
              />
              <RoomHostMenu disabled={hostControlsDisabled} cancelPending={props.cancelPending ?? false} onCancel={props.onCancel} />
            </div>
          ) : undefined
        }
      />
      {role === "host" && status === "open" && guests.length > 0 && <RoomFinishedStrip guests={guests} labels={people.labels} />}
      <main className="mx-auto w-full max-w-lg flex-1 space-y-6 px-4 pt-2 pb-8 md:max-w-2xl">
        {!connected && !accessRemoved && status !== "cancelled" && (
          <p role="status" className="rounded-xl border bg-muted px-4 py-3 text-sm">
            {role === "host" ? "Reconectando..." : "Reconectando…"}
          </p>
        )}
        {accessRemoved && <RoomAccessRemoved />}
        {status === "cancelled" && <RoomCancelled onCreateBill={props.onCreateBill} />}
        {status === "finalized" && <RoomRegistered />}

        {active && (
          <>
            {role === "host" && money && <RoomProgress money={money} />}
            {!money && <p role="alert" className="text-sm text-destructive-text">Não foi possível calcular a divisão.</p>}
            <RoomRoster
              view={view}
              labels={people.labels}
              money={money}
              disabled={hostControlsDisabled}
              removingIds={props.pendingParticipantIds ?? []}
              onRemove={props.onRemoveParticipant}
            />
            {role === "participant" && (status === "closed" ? (
              <p role="status" className="flex min-h-11 items-center rounded-xl bg-muted px-3 text-sm text-muted-foreground">Aguardando confirmação</p>
            ) : (
              <RoomActivity
                activity={activity}
                participants={room.participants}
                items={room.items}
                connected={connected}
                live={!inviteOpen}
                variant="ticker"
              />
            ))}
            <BoardItems
              boardId={boardId}
              view={view}
              rows={rows}
              money={money}
              people={people}
              editing={editing}
              editable={editable}
              pendingItemIds={pendingItemIds}
              claimError={props.claimError}
              splitError={props.splitError}
              onClaim={props.onClaim}
              onShareMember={props.onShareMember}
              onDismissSplitError={props.onDismissSplitError}
            />
          </>
        )}
      </main>
      {active && (
        <BoardFooter
          view={view}
          money={money}
          editing={editing}
          editable={editable}
          hostControlsDisabled={hostControlsDisabled}
          notice={props.notice}
          closePending={props.closePending}
          donePending={props.donePending}
          onReview={props.onReview}
          onReviewLeftovers={props.onReviewLeftovers}
          onDoneChange={props.onDoneChange}
          onClose={props.onClose}
        />
      )}
      {editing.confirmation}
    </div>
  );
}
