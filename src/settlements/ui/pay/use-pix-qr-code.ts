"use client";

import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { generatePixCode } from "@/settlements/application/pix-keys";
import { payloadFailureFrom, type PixPayloadState } from "./pix-payload";

type TimerId = number | NodeJS.Timeout;

interface PixQrCodeOptions {
  open: boolean;
  recipientUserId: string;
  groupId: string;
  qrAmountCents: number;
  setCopyFailed: (failed: boolean) => void;
}

export function usePixQrCode({ open, recipientUserId, groupId, qrAmountCents, setCopyFailed }: PixQrCodeOptions) {
  const timerRef = useRef<TimerId | undefined>(undefined);
  const abortRef = useRef<AbortController | undefined>(undefined);
  const [payload, setPayload] = useState<PixPayloadState>({ status: "idle" });
  const [showPayQr, setShowPayQr] = useState(false);
  const [retrying, setRetrying] = useState(false);

  const generatePayload = useCallback(() => {
    if (qrAmountCents <= 0) return;

    clearTimeout(timerRef.current);
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setRetrying(true);
    setCopyFailed(false);
    setPayload({ status: "loading" });

    const settle = (next: PixPayloadState) => {
      if (controller.signal.aborted) return;
      setRetrying(false);
      setPayload(next);
    };

    void (async () => {
      try {
        const code = await generatePixCode({
          recipientUserId,
          amountCents: qrAmountCents,
          groupId,
          signal: controller.signal,
        });
        settle({ status: "ready", code });
      } catch (error) {
        settle(payloadFailureFrom(error));
      }
    })();
  }, [recipientUserId, groupId, qrAmountCents, setCopyFailed]);

  const showLoading = useEffectEvent(() => {
    setPayload({ status: "loading" });
  });

  useEffect(() => {
    if (!open) return;
    if (qrAmountCents <= 0) return;

    showLoading();
    timerRef.current = setTimeout(() => {
      generatePayload();
    }, 500);

    return () => {
      clearTimeout(timerRef.current);
      abortRef.current?.abort();
    };
  }, [open, recipientUserId, groupId, qrAmountCents, generatePayload]);

  const copiaECola = payload.status === "ready" ? payload.code : "";

  return { payload, retrying, showPayQr, setShowPayQr, copiaECola, generatePayload };
}

export type PixQrCode = ReturnType<typeof usePixQrCode>;
