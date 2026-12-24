"use client";

import { useRef, useState, type ReactNode } from "react";
import { SplitModeTag } from "@/expenses/ui/split-mode-tag";
import type { ClaimMode } from "@/expenses/domain/claim-mode";
import { useRoomStore } from "@/rooms/application/room-store";
import { formatRoomTicks } from "@/rooms/domain/claim-quantity";
import type { RoomSnapshot } from "@/rooms/domain/room";
import { takenLeftovers, roomLeftoverItems } from "@/rooms/domain/room-leftovers";
import { leftoverClaimedNotice } from "@/rooms/domain/room-notices";
import { participantNames, remainingTicksFor, roomItem } from "@/rooms/domain/room-snapshot";
import type { RoomBoardNotice } from "@/rooms/ui/board/room-notice";

function modeIcon(mode: ClaimMode): ReactNode {
  return <SplitModeTag mode={mode} variant="icon" size="sm" />;
}

type NoticeAction = { itemId: string; label: string; run: () => Promise<void> };

/** The one-line messages over the board. Taken leftovers wait in line; the rest replace each other. */
export function useRoomNotices(roomId: string) {
  const [notice, setNotice] = useState<RoomBoardNotice | null>(null);
  const lastId = useRef(0);
  const leftoverQueue = useRef<RoomBoardNotice[]>([]);

  function nextId(): number {
    lastId.current += 1;
    return lastId.current;
  }

  function dismiss(id: number) {
    setNotice((current) => (current?.id === id ? null : current));
  }

  function show(icon: ReactNode, children: string) {
    const id = nextId();
    setNotice({ id, icon, children, durationMs: 4000, onDone: () => dismiss(id) });
  }

  function showWithAction(mode: ClaimMode, children: string, action: NoticeAction) {
    const id = nextId();
    const actionNotice = (actionPending: boolean): RoomBoardNotice => ({
      id,
      itemId: action.itemId,
      icon: modeIcon(mode),
      children,
      durationMs: 8000,
      onDone: () => dismiss(id),
      actionLabel: action.label,
      actionPending,
      onAction: () => {
        if (useRoomStore.getState().rooms[roomId]?.pendingItemIds.includes(action.itemId)) return;
        setNotice(actionNotice(true));
        void action.run().finally(() => dismiss(id));
      },
    });
    setNotice(actionNotice(false));
  }

  function showUnavailable(itemId: string) {
    const latest = useRoomStore.getState().rooms[roomId]?.view;
    const remaining = latest ? remainingTicksFor(latest.room, itemId) : 0;
    show(
      modeIcon("per_unit"),
      remaining > 0
        ? `Não está mais disponível. Sobrou ${formatRoomTicks(remaining)}.`
        : "Alguém pegou antes de você.",
    );
  }

  function finishLeftover(id: number) {
    leftoverQueue.current = leftoverQueue.current.filter((queued) => queued.id !== id);
    setNotice(leftoverQueue.current.at(0) ?? null);
  }

  function queueTakenLeftovers(before: RoomSnapshot, after: RoomSnapshot) {
    const listedIds = roomLeftoverItems(before).map(({ item }) => item.id);
    const queued = takenLeftovers(before, after, listedIds).flatMap((taken): RoomBoardNotice[] => {
      const item = roomItem(before, taken.itemId);
      const name = participantNames(after).get(taken.participantId);
      if (name === undefined) return [];
      const id = nextId();
      return [
        {
          id,
          icon: modeIcon(item.splitMode),
          children: leftoverClaimedNotice(name, item),
          durationMs: 4000,
          onDone: () => finishLeftover(id),
        },
      ];
    });
    if (queued.length === 0) return;
    leftoverQueue.current.push(...queued);
    setNotice(leftoverQueue.current.at(0) ?? null);
  }

  return {
    notice,
    show,
    showForMode: (mode: ClaimMode, children: string) => show(modeIcon(mode), children),
    showWithAction,
    showUnavailable,
    queueTakenLeftovers,
    clear: () => setNotice(null),
    clearLeftovers: () => {
      leftoverQueue.current = [];
      setNotice(null);
    },
  };
}

export type RoomNotices = ReturnType<typeof useRoomNotices>;
