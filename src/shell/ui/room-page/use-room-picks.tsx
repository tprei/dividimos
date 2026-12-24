"use client";

import { Info } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import { splitRoomLeftovers } from "@/rooms/application/divide-leftovers";
import { useRoomStore } from "@/rooms/application/room-store";
import {
  editRoomItem,
  onRoomEditFailure,
  readShownRoom,
  type RoomEditFailure,
} from "@/rooms/application/save-item-edits";
import { formatRoomTicks } from "@/rooms/domain/claim-quantity";
import { isEvenSplit } from "@/rooms/domain/claims";
import { itemShares } from "@/rooms/domain/item-edits";
import { pickLine, pickUnit, stepTally, undoDivision, type Pick, type PickTarget } from "@/rooms/domain/pick-line";
import type { AssignmentItemShare, RoomItem, RoomSnapshot, RoomView } from "@/rooms/domain/room";
import { roomLeftoverItems } from "@/rooms/domain/room-leftovers";
import type { RoomLine } from "@/rooms/domain/room-lines";
import { canEditRoom, isRoomHost } from "@/rooms/domain/room-policy";
import { capacityTicks } from "@/rooms/domain/room-preview";
import { activeParticipants, participantNames, remainingTicksFor } from "@/rooms/domain/room-snapshot";
import type { RoomBoardPicks } from "@/rooms/ui/board/room-board";
import { haptics } from "@/shared/device/haptics";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { isStale, LEFTOVERS_CHANGED, settledRoom } from "./use-room-actions";
import type { RoomEntry } from "./use-room-entry";
import type { RoomNotices } from "./use-room-notices";

function editableView(roomId: string): RoomView | null {
  const view = readShownRoom(roomId);
  return view && canEditRoom(view) ? view : null;
}

/** What `Dividir o resto` promised: who shares, and which items have how much free. */
function divisionBasis(room: RoomSnapshot): string {
  return JSON.stringify([
    activeParticipants(room).map(({ id }) => id),
    roomLeftoverItems(room).map(({ item, leftoverTicks }) => [item.id, leftoverTicks]),
  ]);
}

function dividedText(room: RoomSnapshot): string {
  const host = room.participants.find(isRoomHost);
  const name = (host && participantNames(room).get(host.id)) ?? "o anfitrião";
  return `Esse item já está dividido. Peça pra ${name} incluir você.`;
}

function failureText(view: RoomView, { itemId, reason, error }: RoomEditFailure): string {
  if (reason === "split_changed") return "A divisão mudou enquanto você ajustava. Confira.";
  if (reason === "rejected") return requestErrorMessage(error);
  const remaining = remainingTicksFor(view.room, itemId);
  return remaining > 0 ? `Não está mais disponível. Sobrou ${formatRoomTicks(remaining)}.` : "Alguém pegou antes de você.";
}

function useChosenTarget(view: RoomView | null) {
  const [chosen, setTarget] = useState<PickTarget | null>(null);
  const active = view ? activeParticipants(view.room) : [];
  const stillThere =
    view?.role === "host" &&
    chosen !== null &&
    (chosen.kind === "everyone" ? active.length > 1 : active.some(({ id }) => id === chosen.participantId));
  const self: PickTarget = { kind: "person", participantId: view?.room.selfParticipantId ?? "" };
  return { target: chosen && stillThere ? chosen : self, setTarget };
}

function useSplitPanel(view: RoomView | null, entry: RoomEntry["entry"]) {
  const [open, setOpen] = useState<{ itemId: string; adjusted: boolean } | null>(null);
  const openSplitId = open && view && itemShares(view.room, open.itemId).length >= 2 ? open.itemId : null;
  return {
    openSplitId,
    splitSaved: openSplitId !== null && open?.adjusted === true && !(openSplitId in (entry?.edits ?? {})),
    toggleSplit: (itemId: string) =>
      setOpen((current) => (current?.itemId === itemId ? null : { itemId, adjusted: false })),
    closeSplit: () => setOpen(null),
    markAdjusted: (itemId: string, adjusted: boolean) =>
      setOpen((current) => (current?.itemId === itemId ? { itemId, adjusted } : current)),
  };
}

function useUnsavedWarning(unsaved: boolean) {
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);
}

function useDivideRest(roomId: string, notices: RoomNotices) {
  const [dividing, setDividing] = useState(false);

  function undo(before: RoomSnapshot, after: RoomSnapshot, itemIds: readonly string[]) {
    const view = editableView(roomId);
    if (!view) return;
    const unsaved = Object.keys(useRoomStore.getState().rooms[roomId]?.edits ?? {});
    const { changes, skipped } = undoDivision(before, after, view.room, itemIds, unsaved);
    haptics.selectionChanged();
    document.querySelector<HTMLElement>(`[data-room-items~="${itemIds[0]}"]`)?.focus();
    for (const change of changes) editRoomItem({ roomId, ...change });
    if (skipped > 0) notices.show(<Info />, "Alguns itens mudaram e ficaram como estão.");
  }

  async function divideRest() {
    const shown = editableView(roomId);
    if (shown?.role !== "host" || dividing) return;
    setDividing(true);
    notices.clear();
    const listed = divisionBasis(shown.room);
    try {
      const before = await settledRoom(roomId);
      if (!before) return;
      if (divisionBasis(before) !== listed) {
        notices.show(<Info />, LEFTOVERS_CHANGED);
        return;
      }
      const leftovers = roomLeftoverItems(before).map(({ item }) => item);
      const itemIds = leftovers.map(({ id }) => id);
      const after = await splitRoomLeftovers({
        roomId,
        items: leftovers.map(({ id, revision }) => ({ itemId: id, expectedItemRevision: revision })),
        participantIds: activeParticipants(before).map(({ id }) => id),
      });
      haptics.success();
      notices.showWithUndo("O resto foi dividido entre todos.", () => undo(before, after.room, itemIds));
    } catch (error) {
      haptics.error();
      notices.show(<Info />, isStale(error) ? LEFTOVERS_CHANGED : requestErrorMessage(error));
    } finally {
      setDividing(false);
    }
  }

  return { dividing, divideRest };
}

export function useRoomPicks(roomId: string, { entry, view }: RoomEntry, notices: RoomNotices): RoomBoardPicks {
  const { target, setTarget } = useChosenTarget(view);
  const { openSplitId, splitSaved, toggleSplit, closeSplit, markAdjusted } = useSplitPanel(view, entry);
  const division = useDivideRest(roomId, notices);
  useUnsavedWarning(Object.keys(entry?.edits ?? {}).length > 0);

  const reportFailure = useEffectEvent((failure: RoomEditFailure) => {
    const latest = readShownRoom(roomId);
    if (!latest || !activeParticipants(latest.room).some(({ id }) => id === latest.room.selfParticipantId)) return;
    markAdjusted(failure.itemId, false);
    haptics.error();
    notices.show(<Info />, failureText(latest, failure));
  });
  useEffect(() => onRoomEditFailure(roomId, (failure) => reportFailure(failure)), [roomId]);

  function apply(choose: (current: RoomView) => Pick) {
    const current = editableView(roomId);
    if (!current) return;
    const result = choose(current);
    if (result.kind === "refused") {
      haptics.error();
      notices.show(<Info />, result.reason === "divided" ? dividedText(current.room) : "Todas as unidades já têm dono.");
      return;
    }
    haptics.selectionChanged();
    for (const change of result.changes) editRoomItem({ roomId, ...change });
  }

  function level(itemId: string) {
    if (!editableView(roomId)) return;
    markAdjusted(itemId, true);
    editRoomItem({ roomId, itemId, edit: { kind: "members", changes: {} } });
  }

  function split(item: RoomItem, shares: AssignmentItemShare[]) {
    if (isEvenSplit(capacityTicks(item), shares)) return level(item.id);
    if (!editableView(roomId)) return;
    const pending = useRoomStore.getState().rooms[roomId]?.edits[item.id];
    const revision = pending?.kind === "split" ? pending.revision : item.revision;
    markAdjusted(item.id, true);
    editRoomItem({ roomId, itemId: item.id, edit: { kind: "split", shares, revision } });
  }

  return {
    target,
    setTarget: (next: PickTarget) => {
      haptics.selectionChanged();
      closeSplit();
      setTarget(next);
    },
    openSplitId,
    splitSaved,
    toggleSplit: (itemId: string) => {
      haptics.selectionChanged();
      toggleSplit(itemId);
    },
    split,
    level,
    pick: (line: RoomLine) => apply((current) => pickLine(current, line, target)),
    pickUnit: (item: RoomItem) => apply((current) => pickUnit(current, item, target)),
    step: (item: RoomItem, step: 1 | -1) =>
      apply((current) =>
        stepTally(current, item, target.kind === "person" ? target.participantId : current.room.selfParticipantId, step),
      ),
    ...division,
  };
}
