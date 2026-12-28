"use client";

import { useEffect, useState } from "react";
import { roomMoney } from "@/marketing/domain/room-money";
import { ANA } from "@/marketing/domain/sample-people";
import { applyItemEdits } from "@/rooms/domain/item-edits";
import { pickLine, pickUnit, type Pick, type PickTarget } from "@/rooms/domain/old-board/pick-line";
import type { RoomView } from "@/rooms/domain/room";
import { haptics } from "@/shared/device/haptics";
import { formatBRL } from "@/shared/kernel/cents";
import { PixSheet } from "./pix-sheet";
import { RoomScreen } from "./room-screen";
import { useFocusOnArrival } from "./use-focus-on-arrival";

const PIX_DELAY_MS = 900;

type Stage = "picking" | "done" | "paying";

interface RoomFlowProps {
  start: RoomView;
  playing: boolean;
  arriving?: boolean;
  guest?: boolean;
}

export function RoomFlow({ start, playing, arriving = false, guest = false }: RoomFlowProps) {
  const [view, setView] = useState(start);
  const [stage, setStage] = useState<Stage>("picking");
  const boardTitle = useFocusOnArrival(stage !== "paying", playing, guest);
  const sheetTitle = useFocusOnArrival(stage === "paying", playing);
  const { room } = view;
  const target: PickTarget = { kind: "person", participantId: room.selfParticipantId };
  const { withFeeCents } = roomMoney(room).byParticipant[room.selfParticipantId];

  useEffect(() => {
    if (stage !== "done" || guest) return;
    const timer = setTimeout(() => setStage(withFeeCents > 0 ? "paying" : "picking"), PIX_DELAY_MS);
    return () => clearTimeout(timer);
  }, [stage, withFeeCents, guest]);

  const apply = (picked: Pick) => {
    if (picked.kind === "refused") {
      if (!playing) haptics.error();
      return;
    }
    if (!playing) haptics.selectionChanged();
    setStage("picking");
    setView(applyItemEdits(view, Object.fromEntries(picked.changes.map(({ itemId, edit }) => [itemId, edit]))));
  };

  const toggleDone = () => {
    if (!playing) haptics.success();
    setStage(stage === "picking" ? "done" : "picking");
  };

  return (
    <>
      <p role="status" className="sr-only">
        {!playing && view !== start && stage === "picking" && `Sua parte: ${formatBRL(withFeeCents)}`}
      </p>
      <div inert={stage === "paying"} className="flex min-h-0 flex-1 flex-col">
        <RoomScreen
          view={view}
          arriving={arriving}
          picks={{
            pick: (line) => apply(pickLine(view, line, target)),
            pickUnit: (item) => apply(pickUnit(view, item, target)),
          }}
          done={stage !== "picking"}
          titleRef={boardTitle}
          onDone={toggleDone}
        />
      </div>
      {stage === "paying" && (
        <PixSheet
          payee={ANA}
          note={`${ANA.firstName} fechou a conta.`}
          cents={withFeeCents}
          titleRef={sheetTitle}
          onClose={() => setStage("picking")}
        />
      )}
    </>
  );
}
