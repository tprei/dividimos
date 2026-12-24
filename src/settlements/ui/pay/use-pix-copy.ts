"use client";

import { useCallback } from "react";
import toast from "react-hot-toast";
import { copyText } from "@/shared/device/clipboard";
import { haptics } from "@/shared/device/haptics";

interface PixCopyOptions {
  copiaECola: string;
  setCopied: (copied: boolean) => void;
  setCopyFailed: (failed: boolean) => void;
}

export function usePixCopy({ copiaECola, setCopied, setCopyFailed }: PixCopyOptions) {
  const handleCopy = useCallback(async () => {
    if (!copiaECola) return;
    if (await copyText(copiaECola)) {
      haptics.success();
      setCopied(true);
      setCopyFailed(false);
      toast.success("Código copiado");
      setTimeout(() => setCopied(false), 2000);
    } else {
      toast.error(
        "Não foi possível copiar. Use o código abaixo para copiar manualmente.",
      );
      haptics.error();
      setCopyFailed(true);
    }
  }, [copiaECola, setCopied, setCopyFailed]);

  return { handleCopy };
}
