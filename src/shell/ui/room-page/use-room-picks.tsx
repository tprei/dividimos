"use client";

import { Check, Info } from "lucide-react";
import { useEffect, useEffectEvent, useMemo, useState } from "react";
import { splitRoomLeftovers } from "@/rooms/application/divide-leftovers";
import { useRoomStore } from "@/rooms/application/room-store";
import {
  editRoomItem,
  onRoomEditFailure,
  onRoomPickMoved,
  readShownRoom,
  type RoomEditFailure,
  type RoomPickMove,
} from "@/rooms/application/save-item-edits";
import { formatUnitCount } from "@/rooms/domain/claim-quantity";
import { isEvenSplit } from "@/rooms/domain/claims";
import { itemShares } from "@/rooms/domain/item-edits";
import {
  endDrag,
  followMove,
  recordAction,
  reserveAction,
  settleAction,
  undoAction,
  type RoomOnScreen,
  type UndoAction,
} from "@/rooms/domain/pick-undo";
import {
  everyoneIn,
  isEveryoneLit,
  litPeople,
  pickLine,
  pickUnit,
  regroup,
  repeatOnLine,
  takeFromTally,
  toggleLit,
  type ItemChange,
  type Pick,
  type PickTarget,
} from "@/rooms/domain/pick-line";
import type { AssignmentItemShare, RoomItem, RoomSnapshot, RoomView } from "@/rooms/domain/room";
import { roomLeftoverItems } from "@/rooms/domain/room-leftovers";
import { lineItems, type RoomLine } from "@/rooms/domain/room-lines";
import { canEditRoom, isRoomHost } from "@/rooms/domain/room-policy";
import { capacityTicks } from "@/rooms/domain/room-preview";
import { activeParticipants, participantNames, remainingTicksFor } from "@/rooms/domain/room-snapshot";
import type { PickNudge } from "@/rooms/ui/board/pick-list";
import type { RoomBoardPicks } from "@/rooms/ui/board/room-board";
import { haptics } from "@/shared/device/haptics";
import { useUnsavedWarning } from "@/shared/device/use-unsaved-warning";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { isStale, LEFTOVERS_CHANGED, settledRoom } from "./use-room-actions";
import type { RoomEntry } from "./use-room-entry";
import type { RoomNotices } from "./use-room-notices";

function editableView(roomId: string): RoomView | null {
  const view = readShownRoom(roomId);
  return view && canEditRoom(view) ? view : null;
}

function onScreen(roomId: string): RoomOnScreen | null {
  const entry = useRoomStore.getState().rooms[roomId];
  return entry?.view && canEditRoom(entry.view) ? { view: entry.view, edits: entry.edits } : null;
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
  return remaining > 0
    ? `Não está mais disponível. Sobrou ${formatUnitCount(remaining)}.`
    : "Alguém pegou antes de você.";
}

function useLitPeople(view: RoomView | null) {
  const [chosen, setChosen] = useState<PickTarget | null>(null);
  const [beforeEveryone, setBeforeEveryone] = useState<PickTarget>([]);
  const [openItemId, setOpenItemId] = useState<string | null>(null);
  const opened = view?.role === "host" && canEditRoom(view) && view.room.items.some(({ id }) => id === openItemId);
  const openGroupId = opened ? openItemId : null;
  const target = useMemo((): PickTarget => {
    if (!view) return [];
    if (openGroupId !== null) return itemShares(view.room, openGroupId).map(({ participantId }) => participantId);
    return view.role === "host" && chosen ? litPeople(view.room, chosen) : [view.room.selfParticipantId];
  }, [view, chosen, openGroupId]);

  function light(next: PickTarget) {
    if (view && isEveryoneLit(view.room, next)) setBeforeEveryone(target);
    setChosen(next);
  }

  function closeGroup() {
    if (openGroupId === null) return;
    setChosen(target);
    setOpenItemId(null);
  }

  return {
    target,
    light,
    everyoneToggled: (room: RoomSnapshot) =>
      isEveryoneLit(room, target) ? litPeople(room, beforeEveryone) : everyoneIn(room),
    openGroupId,
    closeGroup,
    toggleGroup: (itemId: string) => {
      if (openGroupId === itemId) return closeGroup();
      setBeforeEveryone([]);
      setOpenItemId(itemId);
    },
  };
}

type ReserveUndo = () => (answered: readonly UndoAction[]) => void;

function useUndoHistory(roomId: string, view: RoomView | null) {
  const [history, setHistory] = useState<readonly UndoAction[]>([]);
  const editable = view !== null && canEditRoom(view);
  if (history.length > 0 && !editable) setHistory([]);

  const follow = useEffectEvent((move: RoomPickMove) => {
    const screen = onScreen(roomId);
    if (screen) setHistory((current) => followMove(current, move, screen));
  });
  useEffect(() => onRoomPickMoved(roomId, (move) => follow(move)), [roomId]);

  function reserve() {
    const waiting = Symbol();
    setHistory((current) => reserveAction(current, waiting));
    return (answered: readonly UndoAction[]) => setHistory((current) => settleAction(current, waiting, answered));
  }

  function edit(changes: readonly ItemChange[], drag: string | null = null) {
    const before = onScreen(roomId);
    if (!before) return;
    for (const change of changes) editRoomItem({ roomId, ...change });
    const after = onScreen(roomId);
    const itemIds = changes.map(({ itemId }) => itemId);
    if (after) setHistory((current) => recordAction(current, before, after, itemIds, drag));
  }

  function takeBack(): number {
    const last = history.at(-1);
    const screen = onScreen(roomId);
    if (!last || !screen) return 0;
    const { changes, skipped } = undoAction(last, screen);
    setHistory((current) => endDrag(current.slice(0, -1)));
    for (const change of changes) editRoomItem({ roomId, ...change });
    return skipped;
  }

  return {
    canUndo: editable && history.length > 0 && !history.at(-1)?.waiting,
    reserve,
    edit,
    takeBack,
    seal: () => setHistory(endDrag),
  };
}

function useDivideRest(roomId: string, notices: RoomNotices, reserve: ReserveUndo) {
  const [dividing, setDividing] = useState(false);

  async function divideRest() {
    const shown = editableView(roomId);
    if (shown?.role !== "host" || dividing) return;
    setDividing(true);
    notices.clear();
    const listed = divisionBasis(shown.room);
    const settle = reserve();
    let answered: readonly UndoAction[] = [];
    try {
      const before = await settledRoom(roomId);
      if (!before) return;
      if (divisionBasis(before) !== listed) {
        notices.show(<Info />, LEFTOVERS_CHANGED);
        return;
      }
      const leftovers = roomLeftoverItems(before).map(({ item }) => item);
      const after = await splitRoomLeftovers({
        roomId,
        items: leftovers.map(({ id, revision }) => ({ itemId: id, expectedItemRevision: revision })),
        participantIds: activeParticipants(before).map(({ id }) => id),
      });
      haptics.success();
      answered = recordAction(
        [],
        { view: { ...shown, room: before }, edits: {} },
        { view: after, edits: {} },
        leftovers.map(({ id }) => id),
      );
      notices.show(<Check />, "O resto foi dividido entre todos.");
    } catch (error) {
      haptics.error();
      notices.show(<Info />, isStale(error) ? LEFTOVERS_CHANGED : requestErrorMessage(error));
    } finally {
      settle(answered);
      setDividing(false);
    }
  }

  return { dividing, divideRest };
}

export function useRoomPicks(roomId: string, { entry, view }: RoomEntry, notices: RoomNotices): RoomBoardPicks {
  const lit = useLitPeople(view);
  const { target, openGroupId } = lit;
  const [repeatLineId, setRepeatLineId] = useState<string | null>(null);
  const [nudge, setNudge] = useState<PickNudge>({ lineId: null, count: 0 });
  const undoList = useUndoHistory(roomId, view);
  const division = useDivideRest(roomId, notices, undoList.reserve);
  useUnsavedWarning(Object.keys(entry?.edits ?? {}).length > 0);

  const reportFailure = useEffectEvent((failure: RoomEditFailure) => {
    const latest = readShownRoom(roomId);
    if (!latest || !activeParticipants(latest.room).some(({ id }) => id === latest.room.selfParticipantId)) return;
    haptics.error();
    notices.show(<Info />, failureText(latest, failure));
  });
  useEffect(() => onRoomEditFailure(roomId, (failure) => reportFailure(failure)), [roomId]);

  function refuse(room: RoomSnapshot, lineId: string, reason: Extract<Pick, { kind: "refused" }>["reason"]) {
    haptics.error();
    switch (reason) {
      case "nobody_lit":
        return setNudge(({ count }) => ({ lineId: null, count: count + 1 }));
      case "units_taken":
        setNudge(({ count }) => ({ lineId, count: count + 1 }));
        return notices.show(<Info />, "Tudo aqui já tem dono. Toque num dos rostos pra mudar.");
      case "divided":
        return notices.show(<Info />, dividedText(room));
      case "none_left":
        return notices.show(<Info />, "Todas as unidades já têm dono.");
    }
  }

  function apply(line: RoomLine, choose: (current: RoomView) => Pick) {
    const current = editableView(roomId);
    if (!current) return;
    const [{ id: lineId }] = lineItems(line);
    const picked = choose(current);
    const staysOpen = picked.kind === "refused" && lineItems(line).some(({ id }) => id === openGroupId);
    if (!staysOpen) lit.closeGroup();
    setRepeatLineId(picked.kind === "change" && picked.adds ? lineId : null);
    if (picked.kind === "refused") return refuse(current.room, lineId, picked.reason);
    haptics.selectionChanged();
    undoList.edit(picked.changes);
  }

  function lightPeople(chooseFrom: (room: RoomSnapshot) => PickTarget) {
    if (!view) return;
    const next = chooseFrom(view.room);
    haptics.selectionChanged();
    setRepeatLineId(null);
    lit.light(next);
    undoList.seal();
    const current = openGroupId === null ? null : editableView(roomId);
    if (!current || openGroupId === null) return;
    undoList.edit([regroup(current.room, openGroupId, next)]);
  }

  function revisionLookedAt(itemId: string): number | undefined {
    const pending = useRoomStore.getState().rooms[roomId]?.edits[itemId];
    if (pending?.kind === "split") return pending.revision;
    return editableView(roomId)?.room.items.find(({ id }) => id === itemId)?.revision;
  }

  function level(itemId: string, drag: string | null = null) {
    const expected = revisionLookedAt(itemId);
    if (expected === undefined) return;
    undoList.edit([{ itemId, edit: { kind: "members", changes: {}, expected } }], drag);
  }

  function split(item: RoomItem, shares: AssignmentItemShare[]) {
    if (isEvenSplit(capacityTicks(item), shares)) return level(item.id, item.id);
    const revision = revisionLookedAt(item.id);
    if (revision === undefined) return;
    undoList.edit([{ itemId: item.id, edit: { kind: "split", shares, revision } }], item.id);
  }

  function undo() {
    haptics.selectionChanged();
    setRepeatLineId(null);
    lit.closeGroup();
    if (undoList.takeBack() > 0) notices.show(<Info />, "Alguns itens mudaram e ficaram como estão.");
  }

  return {
    target,
    togglePerson: (participantId: string) => lightPeople((room) => toggleLit(room, target, participantId)),
    toggleEveryone: () => lightPeople(lit.everyoneToggled),
    repeatLineId,
    nudge,
    openGroupId,
    toggleGroup: (itemId: string) => {
      haptics.selectionChanged();
      setRepeatLineId(null);
      undoList.seal();
      lit.toggleGroup(itemId);
    },
    split,
    level: (itemId: string) => level(itemId),
    endSplit: undoList.seal,
    undo: undoList.canUndo ? undo : null,
    pick: (line: RoomLine) => apply(line, (current) => pickLine(current, line, target)),
    pickUnit: (line: RoomLine, item: RoomItem) => apply(line, (current) => pickUnit(current, item, target)),
    take: (line: RoomLine) => {
      const [item] = lineItems(line);
      apply(line, (current) => takeFromTally(current.room, item, target));
    },
    repeat: (line: RoomLine) => apply(line, (current) => repeatOnLine(current, line, target)),
    ...division,
  };
}
