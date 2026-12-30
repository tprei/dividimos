import { useEffect, useState } from "react";
import { roomNumber, type RoomNumber } from "@/rooms/application/room-number";
import type { RoomNumberCardProps, RoomNumberState } from "@/rooms/ui/share/room-number-card";
import { requestErrorMessage } from "@/shared/kernel/request-error";

type Answer = { number: RoomNumber } | { message: string };

function stateOf(answer: Answer | null, expiredAt: number): RoomNumberState {
  if (answer === null) return { status: "loading" };
  if ("message" in answer) return { status: "failed", message: answer.message };
  const { digits, expiresAt } = answer.number;
  return expiresAt <= expiredAt ? { status: "expired" } : { status: "ready", digits };
}

/** The number of the room's current invite. It is made when the invite is on screen, and lasts a few minutes. */
export function useRoomNumber(roomId: string, joinUrl: string | null, open: boolean): RoomNumberCardProps {
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [expiredAt, setExpiredAt] = useState(0);
  const expiresAt = answer !== null && "number" in answer ? answer.number.expiresAt : null;

  useEffect(() => {
    if (!open || joinUrl === null) return;
    let current = true;
    roomNumber(roomId).then(
      (number) => {
        if (current) setAnswer({ number });
      },
      (error: unknown) => {
        if (current) setAnswer({ message: requestErrorMessage(error) });
      },
    );
    return () => {
      current = false;
      setAnswer(null);
    };
  }, [roomId, joinUrl, open, attempt]);

  useEffect(() => {
    if (expiresAt === null) return;
    const timer = setTimeout(() => setExpiredAt(expiresAt), Math.max(0, expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [expiresAt]);

  return { state: stateOf(answer, expiredAt), onRenew: () => setAttempt((count) => count + 1) };
}
