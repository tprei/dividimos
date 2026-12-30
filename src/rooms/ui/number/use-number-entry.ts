"use client";

import { useEffect, useEffectEvent, useState } from "react";
import { findRoomByNumber } from "@/rooms/application/room-number";
import { digitsOf, isRoomNumber, ROOM_NUMBER_LENGTH } from "@/rooms/domain/room-number";
import { haptics } from "@/shared/device/haptics";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";

/** Long enough to see the last digit land. */
const SETTLE_MS = 400;

export type NumberEntryStatus =
  | { kind: "typing" }
  | { kind: "looking" }
  | { kind: "found" }
  | { kind: "wrong"; message: string }
  | { kind: "failed"; message: string };

export interface NumberEntry {
  digits: string;
  status: NumberEntryStatus;
  type: (digit: string) => void;
  erase: () => void;
  retry: () => void;
}

type Answer = { digits: string; attempt: number; status: NumberEntryStatus };

function statusOf(error: unknown): NumberEntryStatus {
  const wrong = error instanceof RequestError && error.code === "room_number_not_found";
  return { kind: wrong ? "wrong" : "failed", message: requestErrorMessage(error) };
}

function ownsKeys(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.closest("input, textarea, [contenteditable='true']") !== null;
}

/** What someone typed of a room's number, and the search that starts by itself at the fourth digit. */
export function useNumberEntry(onFound: (url: string) => void, initial = ""): NumberEntry {
  const [digits, setDigits] = useState(initial);
  const [attempt, setAttempt] = useState(1);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const answered = answer?.digits === digits && answer.attempt === attempt ? answer.status : null;
  const status: NumberEntryStatus = isRoomNumber(digits) ? (answered ?? { kind: "looking" }) : { kind: "typing" };

  const announce = useEffectEvent((url: string) => onFound(url));

  useEffect(() => {
    if (!isRoomNumber(digits)) return;
    let current = true;
    const settled = new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
    void findRoomByNumber(digits).then(
      async (url) => {
        await settled;
        if (!current) return;
        haptics.success();
        setAnswer({ digits, attempt, status: { kind: "found" } });
        announce(url);
      },
      async (error: unknown) => {
        await settled;
        if (!current) return;
        haptics.error();
        setAnswer({ digits, attempt, status: statusOf(error) });
      },
    );
    return () => {
      current = false;
    };
  }, [digits, attempt]);

  const retry = () => setAttempt((count) => count + 1);
  const show = (next: string) => {
    haptics.selectionChanged();
    if (status.kind === "wrong") retry();
    setDigits(next);
  };
  const type = (digit: string) => {
    if (status.kind === "wrong") show(digit);
    else if (digits.length < ROOM_NUMBER_LENGTH) show(digits + digit);
  };
  const erase = () => {
    if (digits !== "" && status.kind !== "found") show(digits.slice(0, -1));
  };

  const handleKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey || ownsKeys(event.target)) return;
    if (event.key === "Backspace") erase();
    else if (/^\d$/.test(event.key)) type(event.key);
  });
  const handlePaste = useEffectEvent((event: ClipboardEvent) => {
    if (ownsKeys(event.target) || status.kind === "found") return;
    const pasted = digitsOf(event.clipboardData?.getData("text") ?? "");
    if (isRoomNumber(pasted)) show(pasted);
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => handleKey(event);
    const onPaste = (event: ClipboardEvent) => handlePaste(event);
    window.addEventListener("keydown", onKey);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("paste", onPaste);
    };
  }, []);

  return { digits, status, type, erase, retry };
}
