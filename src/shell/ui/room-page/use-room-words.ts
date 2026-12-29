import { useEffect, useState } from "react";
import { replaceRoomWords, roomWords } from "@/rooms/application/room-words";
import type { RoomWordsCardProps, RoomWordsState } from "@/rooms/ui/share/room-words-card";
import { haptics } from "@/shared/device/haptics";
import { requestErrorMessage } from "@/shared/kernel/request-error";

type Outcome = Exclude<RoomWordsState, { status: "loading" }>;

function failed(error: unknown): Outcome {
  return { status: "failed", message: requestErrorMessage(error) };
}

/** The words of the room's current invite, chosen as soon as the host is in it so they are there when asked for. */
export function useRoomWords(roomId: string, joinUrl: string | null): RoomWordsCardProps {
  const [attempt, setAttempt] = useState(1);
  const [swapping, setSwapping] = useState(false);
  const [answer, setAnswer] = useState<{ joinUrl: string; outcome: Outcome } | null>(null);

  useEffect(() => {
    if (joinUrl === null) return;
    let current = true;
    const settle = (outcome: Outcome) => {
      if (current) setAnswer({ joinUrl, outcome });
    };
    roomWords(roomId).then(
      (words) => settle({ status: "ready", words, swapping: false }),
      (error: unknown) => settle(failed(error)),
    );
    return () => {
      current = false;
    };
  }, [roomId, joinUrl, attempt]);

  async function swap() {
    if (joinUrl === null || swapping) return;
    setSwapping(true);
    try {
      const words = await replaceRoomWords(roomId);
      haptics.success();
      setAnswer({ joinUrl, outcome: { status: "ready", words, swapping: false } });
    } catch (error) {
      haptics.error();
      setAnswer({ joinUrl, outcome: failed(error) });
    } finally {
      setSwapping(false);
    }
  }

  function retry() {
    setAnswer(null);
    setAttempt((count) => count + 1);
  }

  const outcome = answer !== null && answer.joinUrl === joinUrl ? answer.outcome : null;
  const state: RoomWordsState =
    outcome === null ? { status: "loading" } : outcome.status === "ready" ? { ...outcome, swapping } : outcome;
  return { state, onSwap: () => void swap(), onRetry: retry };
}
