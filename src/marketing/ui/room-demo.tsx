"use client";

import { visitorRoom } from "@/marketing/domain/sample-bill";
import { DemoPhone } from "./demo-phone";
import type { DemoStep } from "./demo-play";
import { RoomFlow } from "./room-flow";
import { ScanScreen } from "./scan-screen";

const START = visitorRoom();

const STEPS: readonly DemoStep[] = [
  { cue: "scan" },
  { wait: 1700 },
  { cue: "room" },
  { wait: 2300 },
  { tap: "fries" },
  { wait: 350 },
  { tap: "caipirinha-2" },
  { wait: 350 },
  { tap: "soda" },
  { wait: 900 },
  { tap: "pronto" },
  { wait: 6000 },
];

export function RoomDemo() {
  return (
    <DemoPhone label="A conta do boteco no celular da Carla" clock="21:47" steps={STEPS}>
      {({ playing, cue }) =>
        playing && cue === "scan" ? (
          <ScanScreen />
        ) : (
          <RoomFlow start={START} playing={playing} arriving={playing && cue === "room"} />
        )
      }
    </DemoPhone>
  );
}
