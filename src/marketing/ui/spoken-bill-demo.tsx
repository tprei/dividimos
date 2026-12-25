"use client";

import { useEffect, useState } from "react";
import { SPOKEN_BILLS } from "@/marketing/domain/spoken-bills";
import { haptics } from "@/shared/device/haptics";
import { formatBRL } from "@/shared/kernel/cents";
import { DemoPhone } from "./demo-phone";
import type { DemoStep } from "./demo-play";
import { useFocusOnArrival } from "./use-focus-on-arrival";
import { VoiceScreen, type VoicePhase } from "./voice-screen";

const WORD_MS = 330;
const THINKING_MS = 800;

const STEPS: readonly DemoStep[] = [{ wait: 1000 }, { tap: "microfone" }, { wait: 8200 }];

interface Recording {
  spoken: number;
  phase: VoicePhase;
  words: number;
}

function VoiceFlow({ playing }: { playing: boolean }) {
  const [{ spoken, phase, words }, setRecording] = useState<Recording>({ spoken: 0, phase: "idle", words: 0 });
  const bill = SPOKEN_BILLS[spoken % SPOKEN_BILLS.length];
  const length = bill.phrase.split(" ").length;
  const titleRef = useFocusOnArrival(phase === "idle", playing);

  useEffect(() => {
    if (phase !== "listening" && phase !== "thinking") return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const next = () => {
      if (phase === "thinking") setRecording({ spoken, phase: "ready", words: length });
      else if (still || words >= length) setRecording({ spoken, phase: "thinking", words: length });
      else setRecording({ spoken, phase, words: words + 1 });
    };
    const pause = phase === "thinking" ? THINKING_MS : WORD_MS;
    const timer = setTimeout(next, still ? 0 : pause);
    return () => clearTimeout(timer);
  }, [spoken, phase, words, length]);

  const mic = () => {
    if (phase === "thinking") return;
    if (!playing) haptics.tap();
    if (phase === "listening") setRecording({ spoken, phase: "thinking", words: length });
    else setRecording({ spoken: phase === "ready" ? spoken + 1 : spoken, phase: "listening", words: 0 });
  };

  const finish = () => {
    if (!playing) haptics.success();
    setRecording({ spoken: spoken + 1, phase: "idle", words: 0 });
  };

  return (
    <>
      <p role="status" className="sr-only">
        {!playing && phase === "ready" && `Conta entendida: ${bill.title}, ${formatBRL(bill.cents)}`}
      </p>
      <VoiceScreen
        bill={bill}
        phase={phase}
        words={words}
        titleRef={titleRef}
        onMic={mic}
        onConfirm={finish}
        onLeave={() => setRecording({ spoken, phase: "idle", words: 0 })}
      />
    </>
  );
}

export function SpokenBillDemo() {
  return (
    <DemoPhone label="Uma conta falada no celular" clock="19:12" steps={STEPS} tucked>
      {({ playing }) => <VoiceFlow playing={playing} />}
    </DemoPhone>
  );
}
