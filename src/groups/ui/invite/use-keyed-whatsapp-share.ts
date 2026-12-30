"use client";

import { useCallback, useEffect, useRef } from "react";
import toast from "react-hot-toast";
import { haptics } from "@/shared/device/haptics";
import { shareKeyedLinkToWhatsApp, type KeyedLinkShare, type KeyedWhatsAppOutcome } from "@/shared/device/share";

function announce(outcome: KeyedWhatsAppOutcome): void {
  switch (outcome) {
    case "copied":
      haptics.success();
      toast.success("Mensagem copiada, é só colar no WhatsApp");
      return;
    case "unsupported":
      toast.error("Não foi possível compartilhar. Use “Copiar link”.");
      return;
    case "clipboard_failed":
      toast.error("Não foi possível copiar a mensagem. Tente novamente.");
      return;
    case "popup_blocked":
      toast.error("Não foi possível abrir o WhatsApp. Tente novamente.");
      return;
    case "dispatched":
    case "shared":
    case "dismissed":
      return;
  }
}

export function useKeyedWhatsAppShare(active = true): (share: KeyedLinkShare) => Promise<KeyedWhatsAppOutcome | null> {
  const pendingRef = useRef<symbol | null>(null);

  useEffect(() => {
    return () => {
      pendingRef.current = null;
    };
  }, [active]);

  return useCallback(
    async (share: KeyedLinkShare) => {
      if (!active || pendingRef.current !== null) return null;
      const run = Symbol();
      pendingRef.current = run;
      try {
        const outcome = await shareKeyedLinkToWhatsApp(share);
        if (pendingRef.current !== run) return null;
        announce(outcome);
        return outcome;
      } finally {
        if (pendingRef.current === run) pendingRef.current = null;
      }
    },
    [active],
  );
}
