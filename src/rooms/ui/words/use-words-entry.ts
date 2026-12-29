"use client";

import { useEffect, useEffectEvent, useState } from "react";
import { findRoomByWords } from "@/rooms/application/room-words";
import { finishedWords, lettersOf, parseRoomWords, readTypedWords, roomWordsText, type TypedRoomWords } from "@/rooms/domain/room-words";
import { haptics } from "@/shared/device/haptics";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";

/** Long enough to see the second word turn over, and to go on typing it. */
const SETTLE_MS = 700;
const ALPHABET = Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ");

export type WordsEntryStatus =
  | { kind: "typing" }
  | { kind: "looking" }
  | { kind: "found" }
  | { kind: "wrong"; message: string }
  | { kind: "failed"; message: string };

export interface WordsEntry {
  typed: TypedRoomWords;
  status: WordsEntryStatus;
  next: ReadonlySet<string>;
  canErase: boolean;
  type: (letter: string) => void;
  erase: () => void;
  retry: () => void;
}

type Answer = { code: string; attempt: number; status: WordsEntryStatus };

const NOTHING: TypedRoomWords = { first: { letters: "", word: null }, second: { letters: "", word: null } };

function statusOf(error: unknown): WordsEntryStatus {
  const wrong = error instanceof RequestError && error.code === "room_words_not_found";
  return { kind: wrong ? "wrong" : "failed", message: requestErrorMessage(error) };
}

function ownsKeys(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.closest("input, textarea, [contenteditable='true']") !== null;
}

/** What someone typed of a room's two words, and the search that starts by itself once both are complete. */
export function useWordsEntry(onFound: (url: string) => void, initial = ""): WordsEntry {
  const [stream, setStream] = useState(initial);
  const [attempt, setAttempt] = useState(1);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const typed = readTypedWords(stream) ?? NOTHING;
  const words = finishedWords(typed);
  const code = words && roomWordsText(words);
  const answered = answer?.code === code && answer?.attempt === attempt ? answer.status : null;
  const status: WordsEntryStatus = code === null ? { kind: "typing" } : (answered ?? { kind: "looking" });
  const startsOver = status.kind === "wrong";
  const base = startsOver ? "" : stream;
  const next = new Set(ALPHABET.filter((letter) => readTypedWords(base + letter) !== null));

  const announce = useEffectEvent((url: string) => onFound(url));

  useEffect(() => {
    const wanted = code === null ? null : parseRoomWords(code);
    if (code === null || wanted === null) return;
    let current = true;
    const settled = new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
    void findRoomByWords(wanted).then(
      async (url) => {
        await settled;
        if (!current) return;
        haptics.success();
        setAnswer({ code, attempt, status: { kind: "found" } });
        announce(url);
      },
      async (error: unknown) => {
        await settled;
        if (!current) return;
        haptics.error();
        setAnswer({ code, attempt, status: statusOf(error) });
      },
    );
    return () => {
      current = false;
    };
  }, [code, attempt]);

  const take = (text: string) => {
    if (status.kind === "found" || readTypedWords(text) === null) return;
    haptics.selectionChanged();
    if (startsOver) setAttempt((count) => count + 1);
    setStream(text);
  };
  const type = (letter: string) => take(base + letter);
  const erase = () => {
    if (stream !== "") take(stream.slice(0, -1));
  };

  const handleKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey || ownsKeys(event.target)) return;
    if (event.key === "Backspace") erase();
    else if (event.key.length === 1 && lettersOf(event.key).length === 1) type(lettersOf(event.key));
  });
  const handlePaste = useEffectEvent((event: ClipboardEvent) => {
    if (ownsKeys(event.target)) return;
    const pasted = lettersOf(event.clipboardData?.getData("text") ?? "");
    if (parseRoomWords(pasted) !== null) take(pasted);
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

  return {
    typed,
    status,
    next,
    canErase: stream !== "" && status.kind !== "found",
    type,
    erase,
    retry: () => setAttempt((count) => count + 1),
  };
}
