"use client";

import { ReceiptText, Undo2 } from "lucide-react";
import { useCallback, useId, useMemo, useState } from "react";
import { RoomActivity } from "@/components/assignment-room/room-activity";
import { EVERYONE, RoomDock } from "@/components/assignment-room/room-dock";
import { RoomDoneToggle } from "@/components/assignment-room/room-done-toggle";
import { RoomFinishedStrip } from "@/components/assignment-room/room-finished-strip";
import { RoomFooter } from "@/components/assignment-room/room-footer";
import { RoomHostControls, RoomHostMenu } from "@/components/assignment-room/room-host-controls";
import { RoomLine } from "@/components/assignment-room/room-line";
import { RoomNotice, type RoomNoticeProps } from "@/components/assignment-room/room-notice";
import { RoomShare } from "@/components/assignment-room/room-share";
import { useRoomShareWrites, type WriteShares } from "@/components/assignment-room/use-room-share-writes";
import { ComputedAmount } from "@/components/shared/computed-amount";
import { ScreenHeader } from "@/components/shared/screen-header";
import { Button } from "@/components/ui/button";
import { haptics } from "@/hooks/use-haptics";
import { groupRoomLines } from "@/lib/assignment-room-items";
import { explainParticipantTotal, previewItemSplitCents, projectAssignmentRoomMoney, roomLeftoverItems } from "@/lib/assignment-room-projection";
import { changedShares } from "@/lib/assignment-room-split";
import { isItemIcon } from "@/lib/item-icons";
import { displayNames } from "@/lib/people";
import type {
  AssignmentRoomActivity,
  AssignmentRoomView,
  SplitAssignmentLeftoversInput,
} from "@/types/assignment-room";

export type RoomBoardNotice = RoomNoticeProps & { id: string | number; itemId?: string };

export interface RoomBoardProps {
  view: AssignmentRoomView;
  connected: boolean;
  joinUrl: string | null;
  claimError: { itemId: string; participantId: string; message: string } | null;
  splitError: { itemId: string; message: string } | null;
  activity?: AssignmentRoomActivity | null;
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
  onDoneChange: (done: boolean) => void;
  onWriteShares: WriteShares;
  onSplitLeftovers: (items: SplitAssignmentLeftoversInput["items"], participantIds: string[]) => Promise<boolean>;
  onRotateInvite: () => void;
  onRemoveParticipant: (participantId: string) => void;
  onClose: () => void;
  onCancel: () => void;
  onCreateBill: () => void;
}

export function RoomBoard({
  view,
  connected,
  joinUrl,
  claimError,
  splitError,
  activity = null,
  notice,
  pendingParticipantIds = [],
  rotatingInvite = false,
  inviteOpen,
  onInviteOpenChange,
  inviteError,
  closePending = false,
  cancelPending = false,
  donePending = false,
  onBack,
  onReview,
  onDoneChange,
  onWriteShares,
  onSplitLeftovers,
  onRotateInvite,
  onRemoveParticipant,
  onClose,
  onCancel,
  onCreateBill,
}: RoomBoardProps) {
  const { role } = view;
  const { selfParticipantId } = view.room;
  const headingId = useId();
  const { optimistic, saving, save } = useRoomShareWrites(view.room.claims, onWriteShares);
  const room = useMemo(() => ({
    ...view.room,
    claims: [
      ...view.room.claims.filter((claim) => optimistic[claim.itemId] === undefined),
      ...Object.entries(optimistic).flatMap(([itemId, shares]) => shares.map((share) => ({ itemId, ...share }))),
    ],
  }), [optimistic, view.room]);
  const projection = useMemo(() => projectAssignmentRoomMoney(room), [room]);
  const roomMoney = projection.ok ? projection.value : null;
  const showItemIcons = room.items.some((item) => isItemIcon(item.icon));
  const activeParticipants = useMemo(
    () => room.participants.filter((participant) => !participant.removed).sort((left, right) => left.ordinal - right.ordinal),
    [room.participants],
  );
  const labels = useMemo(() => displayNames(
    activeParticipants.map((person) => ({ ...person, name: person.displayName })),
    { style: "short", viewerId: selfParticipantId },
  ), [activeParticipants, selfParticipantId]);
  const lines = useMemo(() => groupRoomLines(room.items), [room.items]);
  const leftovers = useMemo(() => roomLeftoverItems(room), [room]);

  const [pickedTarget, setTarget] = useState(selfParticipantId);
  const target = pickedTarget === EVERYONE || activeParticipants.some(({ id }) => id === pickedTarget) ? pickedTarget : selfParticipantId;
  const everyone = target === EVERYONE;
  const targets = useMemo(() => everyone ? activeParticipants.map(({ id }) => id) : [target], [activeParticipants, everyone, target]);
  const [expandedItemId, setExpandedItemId] = useState<string | null>(null);
  const [splitPending, setSplitPending] = useState(false);
  const [undo, setUndo] = useState<{ id: number; claims: typeof room.claims; itemIds: string[] } | null>(null);

  const host = role === "host";
  const guests = activeParticipants.filter((participant) => participant.id !== selfParticipantId);
  const selfDone = activeParticipants.some((participant) => participant.id === selfParticipantId && participant.done);
  const accessRemoved = !host && !activeParticipants.some(({ id }) => id === selfParticipantId);
  const roomEditable = connected && !accessRemoved && (room.status === "open" || (host && room.status === "closed"));
  const hostControlsDisabled = !connected || saving || splitPending || pendingParticipantIds.length > 0 || closePending || cancelPending;
  const inviteVisible = host && room.status === "open";
  const rosterCount = activeParticipants.length === 1 ? "1 pessoa" : `${activeParticipants.length} pessoas`;
  const total = !host && roomMoney && !accessRemoved && (room.status === "open" || room.status === "closed")
    ? explainParticipantTotal(room, selfParticipantId, roomMoney)
    : null;
  const listed = !accessRemoved && view.room.status !== "cancelled" && view.room.status !== "finalized";

  let hint = `${room.title}, ${rosterCount} na sala`;
  if (host) {
    hint = "Toque no que é seu";
    if (everyone) hint = "Toque no que foi de todos";
    else if (target !== selfParticipantId) hint = `Toque no que é de ${labels.get(target) ?? ""}`;
  }

  const previewCents = useCallback((itemId: string, shares: Parameters<typeof previewItemSplitCents>[2]) => {
    const preview = previewItemSplitCents(room, itemId, shares);
    return preview.ok ? preview.value : null;
  }, [room]);

  async function splitRest() {
    const before = view.room.claims;
    const items = leftovers.map(({ item }) => ({ itemId: item.id, expectedItemRevision: item.revision }));
    haptics.impact();
    setSplitPending(true);
    try {
      if (await onSplitLeftovers(items, activeParticipants.map(({ id }) => id))) {
        setUndo({ id: Date.now(), claims: before, itemIds: items.map(({ itemId }) => itemId) });
      }
    } finally {
      setSplitPending(false);
    }
  }

  function undoSplit() {
    if (!undo) return;
    setUndo(null);
    for (const itemId of undo.itemIds) {
      const item = view.room.items.find((candidate) => candidate.id === itemId);
      if (!item) continue;
      const previous = undo.claims.filter((claim) => claim.itemId === itemId).map(({ participantId, ticks }) => ({ participantId, ticks }));
      const current = view.room.claims.filter((claim) => claim.itemId === itemId);
      if (changedShares(current, previous).length > 0) void save(itemId, previous, item.revision);
    }
  }

  return (
    <div className="flex min-h-full flex-col bg-background [&>header]:mx-auto [&>header]:w-full [&>header]:max-w-lg md:[&>header]:max-w-2xl [&>header_h1]:whitespace-normal">
      <ScreenHeader
        title={host ? view.room.title : "O que você consumiu?"}
        subtitle={hint}
        back={host}
        onBack={onBack}
        action={
          inviteVisible ? (
            <div className="flex items-center">
              <RoomShare
                url={joinUrl}
                open={inviteOpen}
                onOpenChange={onInviteOpenChange}
                rotating={rotatingInvite}
                rotationDisabled={!connected}
                errorMessage={inviteError}
                onRotate={onRotateInvite}
                latestActivity={activity}
                participants={view.room.participants}
                items={view.room.items}
                connected={connected}
              />
              <RoomHostMenu disabled={hostControlsDisabled} onCancel={onCancel} />
            </div>
          ) : undefined
        }
      />
      {host && room.status === "open" && guests.length > 0 && <RoomFinishedStrip guests={guests} labels={labels} />}
      <main className="mx-auto w-full max-w-lg flex-1 space-y-4 px-4 pt-2 pb-6 md:max-w-2xl">
        {!connected && !accessRemoved && view.room.status !== "cancelled" && (
          <p role="status" className="rounded-xl border bg-muted px-4 py-3 text-sm">
            {view.role === "host" ? "Reconectando..." : "Reconectando…"}
          </p>
        )}

        {accessRemoved && (
          <section className="rounded-2xl border bg-card p-5">
            <h2 className="font-heading text-lg font-semibold">Seu acesso foi removido</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              Suas escolhas foram liberadas. Peça um novo convite ao anfitrião se precisar voltar.
            </p>
          </section>
        )}

        {view.room.status === "cancelled" && (
          <section className="flex flex-col items-center rounded-3xl border bg-card px-5 py-10 text-center" aria-labelledby="room-cancelled-heading">
            <div className="flex size-16 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <ReceiptText className="size-8" aria-hidden="true" />
            </div>
            <h2 id="room-cancelled-heading" className="mt-5 font-heading text-xl font-semibold">Sala cancelada</h2>
            <p className="mt-2 max-w-sm text-sm text-muted-foreground">
              Nenhuma conta foi registrada por esta sala. Você pode começar outra conta sem reaproveitar este convite.
            </p>
            <Button type="button" className="mt-6 w-full max-w-sm" onClick={onCreateBill}>
              Criar outra sala
            </Button>
          </section>
        )}


        {view.room.status === "finalized" && (
          <section className="rounded-2xl border bg-card p-4">
            <h2 className="font-heading font-semibold">Conta registrada</h2>
            <p className="mt-1 text-sm text-muted-foreground">A divisão atual está disponível para consulta.</p>
          </section>
        )}

        {listed && (
          <>
            {!roomMoney && <p role="alert" className="text-sm text-destructive-text">Não foi possível calcular a divisão.</p>}
            {!host && (view.room.status === "closed" ? (
              <p role="status" className="flex min-h-11 items-center rounded-xl bg-muted px-3 text-sm text-muted-foreground">Aguardando confirmação</p>
            ) : (
              <RoomActivity activity={activity} participants={view.room.participants} items={view.room.items} connected={connected} live={!inviteOpen} variant="ticker" />
            ))}
            {lines.length === 0 ? (
              <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">Esta sala não tem itens.</p>
            ) : (
              <section aria-labelledby={headingId}>
                <h2 id={headingId} className="sr-only">Itens</h2>
                <ul className="divide-y rounded-2xl border bg-card">
                  {lines.map((items) => {
                    const [first] = items;
                    let error: string | null = null;
                    if (claimError && claimError.participantId === selfParticipantId && items.some(({ id }) => id === claimError.itemId)) error = claimError.message;
                    else if (splitError && items.some(({ id }) => id === splitError.itemId)) error = splitError.message;
                    return (
                      <RoomLine
                        key={first.id}
                        items={items}
                        claims={room.claims}
                        money={roomMoney}
                        participants={activeParticipants}
                        labels={labels}
                        selfParticipantId={selfParticipantId}
                        targets={host ? targets : [selfParticipantId]}
                        everyone={host && everyone}
                        showIcon={showItemIcons}
                        disabled={!roomEditable || !roomMoney}
                        host={host}
                        expanded={expandedItemId === first.id}
                        error={error}
                        previewCents={previewCents}
                        onToggleParts={() => setExpandedItemId((current) => current === first.id ? null : first.id)}
                        onShares={(item, shares) => save(item.id, shares, item.revision)}
                      />
                    );
                  })}
                </ul>
              </section>
            )}
          </>
        )}
      </main>
      {!accessRemoved && (room.status === "open" || room.status === "closed") && (
        <div className="sticky bottom-0 z-20">
          {(notice || undo) && (
            <div className="mx-auto max-w-lg space-y-2 px-4 pb-2 md:max-w-2xl">
              {undo && (
                <RoomNotice key={undo.id} icon={<Undo2 />} durationMs={8000} onDone={() => setUndo(null)} actionLabel="Desfazer" onAction={undoSplit}>
                  O resto foi dividido entre todos.
                </RoomNotice>
              )}
              {notice && <RoomNotice key={notice.id} {...notice} />}
            </div>
          )}
          {host && (
            <>
              <RoomDock
                participants={activeParticipants}
                labels={labels}
                money={roomMoney?.byParticipant ?? null}
                selfParticipantId={selfParticipantId}
                target={target}
                disabled={hostControlsDisabled}
                removable={room.status === "open"}
                onTarget={setTarget}
                onRemove={onRemoveParticipant}
              />
              <RoomHostControls
                totalCents={room.totalCents}
                unclaimedCents={roomMoney?.unclaimedItemsCents ?? 0}
                leftoverItemCount={leftovers.length}
                peopleCount={activeParticipants.length}
                complete={Boolean(roomMoney) && leftovers.length === 0 && room.items.length > 0}
                closed={room.status === "closed"}
                disabled={hostControlsDisabled}
                closePending={closePending}
                splitPending={splitPending}
                onSplitLeftovers={() => void splitRest()}
                onReturnToReview={onReview}
                onClose={onClose}
              />
            </>
          )}
          {!host && total?.ok && (
            <RoomFooter
              summary={<><p className="text-xs text-muted-foreground">Sua parte</p><ComputedAmount size="lg" cents={total.value.resultCents} explanation={total.value} label="Sua parte" /></>}
              action={room.status === "open" ? <RoomDoneToggle done={selfDone} disabled={!roomEditable || donePending} onDoneChange={onDoneChange} /> : undefined}
            />
          )}
        </div>
      )}
    </div>
  );
}
