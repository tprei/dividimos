"use client";

import { useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { copyText } from "@/shared/device/clipboard";
import { haptics } from "@/shared/device/haptics";

/** "Já paguei" takes the place of the copy button, so a double tap on copy must not reach it. */
const AFTER_COPY_PAUSE_MS = 600;

export type CopyState = "idle" | "just-copied" | "copied" | "failed";

export function usePixCopy(copiedBefore: boolean) {
  const [copy, setCopy] = useState<CopyState>(copiedBefore ? "copied" : "idle");
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  /** Resolves to whether the code reached the clipboard. */
  const copyCode = async (code: string): Promise<boolean> => {
    if (!(await copyText(code))) {
      haptics.error();
      toast.error("Não foi possível copiar. Use o código abaixo para copiar manualmente.");
      setCopy("failed");
      return false;
    }
    haptics.success();
    setCopy("just-copied");
    timer.current = window.setTimeout(
      () => setCopy((current) => (current === "just-copied" ? "copied" : current)),
      AFTER_COPY_PAUSE_MS,
    );
    return true;
  };
  const resetCopy = () => setCopy("idle");

  return { copy, copyCode, resetCopy };
}
