"use client";

import { useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { copyText } from "@/shared/device/clipboard";
import { haptics } from "@/shared/device/haptics";

/** "Já paguei" takes the place of the copy button, so a double tap on copy must not reach it. */
const AFTER_COPY_PAUSE_MS = 600;

export type CopyState = "idle" | "just-copied" | "copied" | "failed";

interface LastCopy {
  copy: CopyState;
  /** Null when there is none, or it was copied on an earlier visit. */
  code: string | null;
  cents?: number;
}

/** `shown` is on screen now. Its code is null while it is not known. */
export function usePixCopy(
  copiedBefore: { cents?: number } | undefined,
  shown: { code: string | null; cents: number },
) {
  const [last, setLast] = useState<LastCopy>({
    copy: copiedBefore ? "copied" : "idle",
    code: null,
    cents: copiedBefore?.cents,
  });
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  /** Resolves to whether the code reached the clipboard. */
  const copyCode = async (code: string, cents: number): Promise<boolean> => {
    const reached = await copyText(code);
    window.clearTimeout(timer.current);
    if (!reached) {
      haptics.error();
      toast.error("Não foi possível copiar. Use o código abaixo para copiar manualmente.");
      setLast({ copy: "failed", code: null });
      return false;
    }
    haptics.success();
    setLast({ copy: "just-copied", code, cents });
    timer.current = window.setTimeout(
      () => setLast((current) => (current.copy === "just-copied" ? { ...current, copy: "copied" } : current)),
      AFTER_COPY_PAUSE_MS,
    );
    return true;
  };
  const resetCopy = () => {
    window.clearTimeout(timer.current);
    setLast({ copy: "idle", code: null });
  };

  // The debt can change after the copy, and the copied code still asks for the old amount.
  const outdated =
    (last.cents !== undefined && last.cents !== shown.cents) ||
    (last.code !== null && shown.code !== null && last.code !== shown.code);
  const copy = outdated ? "idle" : last.copy;
  return { copy, copiedEarlier: copy === "copied" && last.code === null, copyCode, resetCopy };
}
