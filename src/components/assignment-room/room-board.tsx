"use client";

import { ReceiptText } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { RoomActivity } from "@/components/assignment-room/room-activity";
import { RoomDoneToggle } from "@/components/assignment-room/room-done-toggle";
import { RoomFinishedStrip } from "@/components/assignment-room/room-finished-strip";
import { RoomFooter } from "@/components/assignment-room/room-footer";
import { RoomHostControls, RoomHostMenu, RoomHostPerson } from "@/components/assignment-room/room-host-controls";
import { RoomItemRow } from "@/components/assignment-room/room-item-row";
import { RoomItemSplit } from "@/components/assignment-room/room-item-split";
import { RoomNotice, type RoomNoticeProps } from "@/components/assignment-room/room-notice";
import { RoomParticipantAvatar } from "@/components/assignment-room/room-participant-avatar";
import { RoomShare } from "@/components/assignment-room/room-share";
import { RoomSharedItem, type RoomShareAmount } from "@/components/assignment-room/room-shared-item";
import { ComputedAmount, type ComputedAmountPerson } from "@/components/shared/computed-amount";
import { Money } from "@/components/shared/money";
import { ScreenHeader } from "@/components/shared/screen-header";
import { SplitModeTag } from "@/components/shared/split-mode-tag";
import { Button } from "@/components/ui/button";
import { discardChoice, useConfirmation } from "@/hooks/use-confirmation";
import { haptics } from "@/hooks/use-haptics";
import { ROOM_TICKS_PER_MILLIUNIT } from "@/lib/assignment-room-money";
import { explainItemAmount, explainParticipantTotal, previewItemSplitCents, projectAssignmentRoomMoney, roomLeftoverItems } from "@/lib/assignment-room-projection";
import { formatRoomTicks, isPartialUnitClaim } from "@/lib/assignment-room-quantity";
import { shareToPercent } from "@/lib/assignment-room-split";
import { isItemIcon } from "@/lib/item-icons";
import { displayNames } from "@/lib/people";
import type {
  AssignmentItemShare,
  AssignmentRoomActivity,
  AssignmentRoomClaim,
  AssignmentRoomItem,
  AssignmentRoomView,
} from "@/types/assignment-room";
import type { AssignmentItemSplitMode } from "@/expenses/domain/claim-mode";

const SPLIT_MODES: readonly AssignmentItemSplitMode[] = ["shared", "per_unit"];

export type RoomBoardNotice = RoomNoticeProps & { id: string | number; itemId?: string };

export interface RoomBoardProps {
  view: AssignmentRoomView;
  connected: boolean;
  joinUrl: string | null;
  pendingItemIds: string[];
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
    splitMode: AssignmentItemSplitMode,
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

export function RoomBoard({
  view,
  connected,
  joinUrl,
  pendingItemIds,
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
  onReviewLeftovers,
  onDoneChange,
  onClaim,
  onShareMember,
  onSwitchSplitMode,
  onSplit,
  onDismissSplitError,
  onRotateInvite,
  onRemoveParticipant,
  onClose,
  onCancel,
  onCreateBill,
}: RoomBoardProps) {
  const { confirm, confirmation } = useConfirmation();

  const { room, role } = view;
  const { selfParticipantId } = room;
  const boardId = useId();
  const projection = useMemo(() => projectAssignmentRoomMoney(room), [room]);
  const roomMoney = projection.ok ? projection.value : null;
  const showItemIcons = room.items.some((item) => isItemIcon(item.icon));
  const roster = useMemo(
    () => room.participants.filter((participant) => !participant.removed || participant.erased).sort((left, right) => left.ordinal - right.ordinal),
    [room.participants],
  );
  const activeParticipants = useMemo(() => roster.filter((participant) => !participant.removed), [roster]);
  const labels = useMemo(() => displayNames(
    activeParticipants.map((person) => ({ ...person, name: person.displayName })),
    { style: "short", viewerId: selfParticipantId },
  ), [activeParticipants, selfParticipantId]);
  const people = useMemo(() => {
    const byId = new Map<string, ComputedAmountPerson>();
    for (const person of activeParticipants) {
      byId.set(person.id, {
        displayName: person.id === selfParticipantId ? person.displayName : labels.get(person.id) ?? person.displayName,
        avatarUrl: person.avatarUrl,
        isViewer: person.id === selfParticipantId,
      });
    }
    return byId;
  }, [activeParticipants, labels, selfParticipantId]);
  const items = useMemo(() => {
    const claimsByItem = new Map<string, AssignmentRoomClaim[]>();
    for (const claim of room.claims) {
      if (!people.has(claim.participantId)) continue;
      const claims = claimsByItem.get(claim.itemId);
      if (claims) claims.push(claim);
      else claimsByItem.set(claim.itemId, [claim]);
    }
    return [...room.items].sort((a, b) => a.ordinal - b.ordinal).map((item) => {
      const claims = claimsByItem.get(item.id) ?? [];
      const ticksByParticipant = new Map(claims.map(({ participantId, ticks }) => [participantId, ticks]));
      const holdings = [];
      for (const participant of activeParticipants) {
        const ticks = ticksByParticipant.get(participant.id);
        if (ticks !== undefined) holdings.push({ participant, ticks });
      }
      return {
        item,
        claims,
        holdings,
        ownTicks: ticksByParticipant.get(selfParticipantId) ?? 0,
        availableTicks: roomMoney?.byItem[item.id].remainingTicks ?? 0,
      };
    });
  }, [activeParticipants, people, room.claims, room.items, roomMoney, selfParticipantId]);

  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [expandedItemIds, setExpandedItemIds] = useState<Set<string>>(new Set());
  const [dirtyItemIds, setDirtyItemIds] = useState<Set<string>>(new Set());
  const [savingItemIds, setSavingItemIds] = useState<Set<string>>(new Set());
  const [switchingItemIds, setSwitchingItemIds] = useState<Set<string>>(new Set());
  const switchFocus = useRef<{ itemId: string; mode: AssignmentItemSplitMode } | null>(null);
  useEffect(() => {
    const target = switchFocus.current;
    if (!target || switchingItemIds.has(target.itemId) || pendingItemIds.includes(target.itemId) || !room.items.some(({ id, splitMode }) => id === target.itemId && splitMode === target.mode)) return;
    switchFocus.current = null;
    if (document.activeElement === document.body) {
      document.getElementById(`${boardId}-menu-${target.itemId}`)?.focus();
    }
  }, [boardId, pendingItemIds, room.items, switchingItemIds]);
  const leftoverItemCount = useMemo(() => roomLeftoverItems(room).length, [room]);
  const roomComplete = leftoverItemCount === 0 && items.length > 0;
  const guests = useMemo(() => activeParticipants.filter((participant) => participant.id !== selfParticipantId), [activeParticipants, selfParticipantId]);
  const selfDone = activeParticipants.some((participant) => participant.id === selfParticipantId && participant.done);
  const accessRemoved = role === "participant" && !people.has(selfParticipantId);
  const roomEditable = connected && !accessRemoved && (room.status === "open" || (role === "host" && room.status === "closed"));
  const hostControlsDisabled =
    !connected ||
    pendingItemIds.length > 0 ||
    pendingParticipantIds.length > 0 ||
    closePending ||
    cancelPending;
  const inviteVisible = role === "host" && room.status === "open";
  const rosterCount = activeParticipants.length === 1 ? "1 pessoa" : `${activeParticipants.length} pessoas`;
  const total = role === "participant" && roomMoney && !accessRemoved && (room.status === "open" || room.status === "closed")
    ? explainParticipantTotal(room, selfParticipantId, roomMoney)
    : null;

  function itemAmount(itemId: string, participantId: string) {
    if (!roomMoney) return null;
    const result = explainItemAmount(room, itemId, participantId, roomMoney);
    return result.ok ? result.value : null;
  }

  function sharedAmounts(itemId: string): RoomShareAmount[] {
    const line = roomMoney?.byItem[itemId];
    if (!line) return [];
    const groups = new Map<number, string[]>();
    for (const { participantId, amountCents } of line.claims) {
      const group = groups.get(amountCents);
      if (group) group.push(participantId);
      else groups.set(amountCents, [participantId]);
    }
    const amounts: RoomShareAmount[] = [];
    for (const memberIds of groups.values()) {
      const explanation = itemAmount(itemId, memberIds[0]);
      if (explanation) amounts.push({ explanation, memberIds });
    }
    return amounts;
  }

  function disclosureId(itemId: string) {
    return `${boardId}-item-${itemId}`;
  }

  function setItemDirty(itemId: string, dirty: boolean) {
    setDirtyItemIds((current) => {
      if (current.has(itemId) === dirty) return current;
      const next = new Set(current);
      if (dirty) next.add(itemId);
      else next.delete(itemId);
      return next;
    });
  }

  function closeItemEditor(itemId: string, restoreFocus = false) {
    setEditingItemId((current) => current === itemId ? null : current);
    setItemDirty(itemId, false);
    if (splitError?.itemId === itemId) onDismissSplitError();
    if (restoreFocus) document.getElementById(disclosureId(itemId))?.focus({ preventScroll: true });
  }

  function toggleDetails(itemId: string) {
    haptics.selectionChanged();
    if (editingItemId === itemId) {
      void leaveBoard(() => closeItemEditor(itemId, true), itemId);
      return;
    }
    setExpandedItemIds((current) => {
      const next = new Set(current);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
  }

  async function switchItemSplitMode(item: AssignmentRoomItem, mode: AssignmentItemSplitMode) {
    setSwitchingItemIds((current) => new Set(current).add(item.id));
    try {
      return await onSwitchSplitMode(item.id, mode, item.revision);
    } finally {
      setSwitchingItemIds((current) => {
        const next = new Set(current);
        next.delete(item.id);
        return next;
      });
    }
  }

  function adjustValues(item: AssignmentRoomItem) {
    if (editingItemId === item.id) return;
    void leaveBoard(async () => {
      if (item.splitMode === "shared" && !(await switchItemSplitMode(item, "per_unit"))) return;
      if (editingItemId) closeItemEditor(editingItemId);
      setEditingItemId(item.id);
    }, editingItemId ?? item.id);
  }

  function switchMode(item: AssignmentRoomItem, mode: AssignmentItemSplitMode) {
    void leaveBoard(async () => {
      const target = { itemId: item.id, mode };
      switchFocus.current = target;
      if (!(await switchItemSplitMode(item, mode))) {
        if (switchFocus.current === target) switchFocus.current = null;
        return;
      }
      if (editingItemId === item.id) closeItemEditor(item.id);
      if (expandedItemIds.has(item.id)) {
        setExpandedItemIds((current) => {
          const next = new Set(current);
          next.delete(item.id);
          return next;
        });
      }
    }, item.id);
  }

  async function saveItemSplit(itemId: string, shares: AssignmentItemShare[], revision: number) {
    setSavingItemIds((current) => new Set(current).add(itemId));
    try {
      return await onSplit(itemId, shares, revision);
    } finally {
      setSavingItemIds((current) => {
        const next = new Set(current);
        next.delete(itemId);
        return next;
      });
    }
  }

  async function leaveBoard(action: (() => void) | undefined, itemId?: string) {
    const busy = itemId
      ? savingItemIds.has(itemId) || pendingItemIds.includes(itemId)
      : savingItemIds.size > 0 || pendingItemIds.length > 0;
    if (busy) return;
    const dirty = itemId ? dirtyItemIds.has(itemId) : dirtyItemIds.size > 0;
    if (dirty && !(await confirm(discardChoice("Descartar as divisões não salvas?")))) return;
    action?.();
  }

  return (
    <div className="flex min-h-full flex-col bg-background [&>header]:mx-auto [&>header]:w-full [&>header]:max-w-lg md:[&>header]:max-w-2xl [&>header_h1]:whitespace-normal">
      <ScreenHeader
        title={view.role === "host" ? view.room.title : "O que você consumiu?"}
        subtitle={role === "host" ? `Sala ${room.status === "open" ? "aberta" : "fechada"}, ${rosterCount}` : `${room.title}, ${rosterCount} na sala`}
        back={view.role === "host"}
        onBack={onBack ? () => void leaveBoard(onBack) : undefined}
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
            <RoomHostMenu disabled={hostControlsDisabled} cancelPending={cancelPending} onCancel={onCancel} />
            </div>
          ) : undefined
        }
      />
      {role === "host" && room.status === "open" && guests.length > 0 && <RoomFinishedStrip guests={guests} labels={labels} />}
      <main className="mx-auto w-full max-w-lg flex-1 space-y-6 px-4 pt-2 pb-8 md:max-w-2xl">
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

        {!accessRemoved && view.room.status !== "cancelled" && view.room.status !== "finalized" && (
          <>
            {view.role === "host" && roomMoney && (
              <section className="rounded-2xl border bg-card p-3" aria-label="Progresso da divisão">
                <div className="flex items-baseline justify-between gap-3">
                  <p className="text-sm font-medium"><Money cents={roomMoney.claimedItemsCents} /> de <Money cents={roomMoney.itemsSubtotalCents} /> com dono</p>
                  <span className="shrink-0 text-xs text-muted-foreground">{new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 0 }).format(roomMoney.itemsSubtotalCents > 0 ? roomMoney.claimedItemsCents / roomMoney.itemsSubtotalCents : 0)}</span>
                </div>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="Valor com dono" aria-valuemin={0} aria-valuemax={roomMoney.itemsSubtotalCents} aria-valuenow={roomMoney.claimedItemsCents}>
                  <div className="h-full rounded-full bg-primary motion-safe:transition-[width] motion-safe:duration-300" style={{ width: new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 2 }).format(roomMoney.itemsSubtotalCents > 0 ? roomMoney.claimedItemsCents / roomMoney.itemsSubtotalCents : 0) }} />
                </div>
              </section>
            )}
            {!roomMoney && <p role="alert" className="text-sm text-destructive-text">Não foi possível calcular a divisão.</p>}

            <section className={view.role === "host" ? "space-y-2" : "sr-only"} aria-labelledby="room-roster-heading">
              <h2 id="room-roster-heading" className="text-sm font-semibold">Na sala</h2>
              <ul className="flex gap-2 overflow-x-auto pb-1">
                {roster.map((participant) => {
                  const name = participant.displayName;
                  const label = labels.get(participant.id) ?? name;
                  return (
                    <li key={participant.id} aria-label={view.role === "participant" ? name : undefined} className="shrink-0">
                      {view.role === "host" ? (
                        <RoomHostPerson participant={participant} label={label} money={roomMoney?.byParticipant[participant.id]} disabled={hostControlsDisabled} removable={view.room.status === "open"} pending={pendingParticipantIds.includes(participant.id)} onRemove={onRemoveParticipant} />
                      ) : (
                        <span className="flex h-9 items-center gap-1.5 rounded-full border bg-card py-1 pr-3 pl-1.5">
                          <RoomParticipantAvatar id={participant.id} person={participant} size="xs" />
                          <span title={name} className="max-w-40 truncate text-xs font-medium">{label}</span>
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>

            {view.role === "participant" && (view.room.status === "closed" ? (
              <p role="status" className="flex min-h-11 items-center rounded-xl bg-muted px-3 text-sm text-muted-foreground">Aguardando confirmação</p>
            ) : (
              <RoomActivity
                activity={activity}
                participants={view.room.participants}
                items={view.room.items}
                connected={connected}
                live={!inviteOpen}
                variant="ticker"
              />
            ))}


            {SPLIT_MODES.map((splitMode) => {
              const rows = items.filter(({ item }) => item.splitMode === splitMode);
              if (rows.length === 0) return null;
              const headingId = `${boardId}-${splitMode}`;
              return (
                <section key={splitMode} aria-labelledby={headingId} className="space-y-2">
                  <h2 id={headingId} className="px-1 text-sm"><SplitModeTag mode={splitMode} /></h2>
                  <ul className="divide-y rounded-2xl border bg-card">
                    {rows.map(({ item, claims, holdings, ownTicks, availableTicks }) => {
                      const pending = pendingItemIds.includes(item.id);
                      const error = claimError?.itemId === item.id && claimError.participantId === selfParticipantId ? claimError.message : null;
                      if (item.splitMode === "shared") {
                        const common = { item, members: holdings.map(({ participant }) => participant), people, selfParticipantId, pending, showIcon: showItemIcons, onMembershipChange: onShareMember };
                        return role === "host" ? (
                          <RoomSharedItem
                            key={item.id}
                            {...common}
                            role="host"
                            disabled={!roomEditable}
                            participants={activeParticipants}
                            amounts={sharedAmounts(item.id)}
                            switching={switchingItemIds.has(item.id)}
                            menuTriggerId={`${boardId}-menu-${item.id}`}
                            onSwitchMode={(mode) => switchMode(item, mode)}
                            onAdjustValues={() => adjustValues(item)}
                          />
                        ) : (
                          <RoomSharedItem key={item.id} {...common} role="participant" disabled={!roomEditable || !roomMoney} amount={itemAmount(item.id, selfParticipantId)} error={error} />
                        );
                      }
                      const common = { item, showIcon: showItemIcons, availableTicks, pending };
                      if (role === "participant") {
                        return (
                          <RoomItemRow
                            key={item.id}
                            {...common}
                            role="participant"
                            disabled={!roomEditable || !roomMoney}
                            ownTicks={ownTicks}
                            amount={isPartialUnitClaim(ownTicks) ? itemAmount(item.id, selfParticipantId) : null}
                            error={error}
                            onClaim={(itemId, ticks) => { void onClaim(itemId, selfParticipantId, ticks, item.revision); }}
                          />
                        );
                      }
                      const capacityTicks = item.quantityMilliunits * ROOM_TICKS_PER_MILLIUNIT;
                      let ringStartPercent = 0;
                      const owners = holdings.map(({ participant, ticks }) => {
                        const ringPercent = shareToPercent(capacityTicks, ticks);
                        const owner = { participant, ticks, ringPercent, ringStartPercent };
                        ringStartPercent += ringPercent;
                        return owner;
                      });
                      const editor = editingItemId === item.id ? (
                        <RoomItemSplit
                          item={item}
                          participants={activeParticipants}
                          claims={claims}
                          selfParticipantId={selfParticipantId}
                          labels={labels}
                          focusParticipantId={claims[0]?.participantId ?? null}
                          pending={pending}
                          disabled={!roomEditable}
                          error={splitError?.itemId === item.id ? splitError.message : null}
                          previewCents={(shares) => {
                            const preview = previewItemSplitCents(room, item.id, shares);
                            return preview.ok ? preview.value : null;
                          }}
                          onSave={(shares, revision) => saveItemSplit(item.id, shares, revision)}
                          onDirtyChange={(dirty) => setItemDirty(item.id, dirty)}
                          onDismissError={() => {
                            if (splitError?.itemId === item.id) onDismissSplitError();
                          }}
                          onClose={() => closeItemEditor(item.id, true)}
                        />
                      ) : null;
                      return (
                        <RoomItemRow
                          key={item.id}
                          {...common}
                          role="host"
                          disabled={!roomEditable}
                          owners={owners}
                          quantityLabel={formatRoomTicks(capacityTicks)}
                          people={people}
                          explainOwnerAmount={(id) => itemAmount(item.id, id)}
                          expanded={expandedItemIds.has(item.id)}
                          editor={editor}
                          disclosureId={disclosureId(item.id)}
                          menuTriggerId={`${boardId}-menu-${item.id}`}
                          onToggleDetails={() => toggleDetails(item.id)}
                          switching={switchingItemIds.has(item.id)}
                          onSwitchMode={(mode) => switchMode(item, mode)}
                          onAdjustValues={() => adjustValues(item)}
                        />
                      );
                    })}
                  </ul>
                </section>
              );
            })}
            {items.length === 0 && <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">Esta sala não tem itens.</p>}

          </>
        )}
      </main>
      {!accessRemoved && (room.status === "open" || room.status === "closed") && (
        <div className="sticky bottom-0 z-10">
          {notice && (
            <div className="mx-auto max-w-lg px-4 pb-[max(0.5rem,env(safe-area-inset-bottom))] md:max-w-2xl">
              {notice.onAction ? (
                <RoomNotice key={notice.id} {...notice} onAction={() => {
                  if (!editingItemId || editingItemId !== notice.itemId) {
                    notice.onAction();
                    return;
                  }
                  void leaveBoard(() => {
                    closeItemEditor(editingItemId);
                    notice.onAction();
                  }, editingItemId);
                }} />
              ) : <RoomNotice key={notice.id} {...notice} />}
            </div>
          )}
          {role === "host" && !editingItemId && dirtyItemIds.size === 0 && savingItemIds.size === 0 && (
            <RoomHostControls
              totalCents={room.totalCents}
              leftoverItemCount={leftoverItemCount}
              complete={Boolean(roomMoney) && roomComplete}
              closed={room.status === "closed"}
              disabled={hostControlsDisabled}
              closePending={closePending}
              onReviewLeftovers={() => void leaveBoard(onReviewLeftovers)}
              onReturnToReview={onReview ? () => void leaveBoard(onReview) : undefined}
              onClose={() => void leaveBoard(onClose)}
            />
          )}
          {role === "participant" && total?.ok && (
            <RoomFooter
              summary={<><p className="text-xs text-muted-foreground">Sua parte</p><ComputedAmount size="lg" cents={total.value.resultCents} explanation={total.value} label="Sua parte" /></>}
              action={room.status === "open" ? <RoomDoneToggle done={selfDone} disabled={!roomEditable} pending={donePending} onDoneChange={onDoneChange} /> : undefined}
            />
          )}
        </div>
      )}
      {confirmation}
    </div>
  );
}
