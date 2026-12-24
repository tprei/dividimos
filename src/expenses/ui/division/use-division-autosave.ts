"use client";

import { useEffect, useRef } from "react";
import type { ItemDivisionValue } from "@/expenses/domain/item-division";

const AUTOSAVE_DELAY_MS = 400;

function divisionKey(value: ItemDivisionValue | null): string {
  if (!value) return "";
  const shares = [...value.shares]
    .sort((a, b) => (a.participantId < b.participantId ? -1 : 1))
    .map((share) => `${share.participantId}:${share.cents}:${share.basisPoints ?? ""}`)
    .join("|");
  return `${value.mode}#${shares}`;
}

type DivisionAutosave = {
  value: ItemDivisionValue | null;
  draft: ItemDivisionValue | null;
  onSave: (value: ItemDivisionValue) => void;
};

/** Saves a complete division shortly after the last change, and at once when the editor closes. */
export function useDivisionAutosave({ value, draft, onSave }: DivisionAutosave) {
  const draftKey = divisionKey(draft);

  const onSaveRef = useRef(onSave);
  const draftRef = useRef(draft);
  const savedKeyRef = useRef(divisionKey(value));
  const timerRef = useRef<number | null>(null);

  const flush = () => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const pending = draftRef.current;
    const pendingKey = divisionKey(pending);
    if (pending !== null && pendingKey !== savedKeyRef.current) {
      savedKeyRef.current = pendingKey;
      onSaveRef.current(pending);
    }
  };
  const flushRef = useRef(flush);

  useEffect(() => {
    onSaveRef.current = onSave;
    draftRef.current = draft;
    flushRef.current = flush;
  });

  useEffect(() => {
    if (draftKey === "" || draftKey === savedKeyRef.current) return;
    timerRef.current = window.setTimeout(() => flushRef.current(), AUTOSAVE_DELAY_MS);
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [draftKey]);

  useEffect(() => () => flushRef.current(), []);

  return flush;
}
