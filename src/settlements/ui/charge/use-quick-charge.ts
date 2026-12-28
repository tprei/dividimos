"use client";

import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { generateSelfPixCode } from "@/settlements/application/pix-keys";
import type { Charge } from "@/settlements/domain/charge";
import { haptics } from "@/shared/device/haptics";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import { discardChoice, useConfirmation } from "@/shared/ui/use-confirmation";
import { useAppStore } from "@/store/app-store";
import { useChargeCode } from "./use-charge-code";
import { useChargeOperation } from "./use-charge-operation";

function chargeErrorMessage(err: unknown): string {
  if (err instanceof RequestError) return requestErrorMessage(err);
  if (err instanceof Error && err.message) return err.message;
  return "Não deu para gerar o Pix";
}

type QuickChargeInput = {
  onClose: () => void;
  onChargeConfirmed: (() => void) | undefined;
};

export function useQuickCharge({ onClose, onChargeConfirmed }: QuickChargeInput) {
  const { confirm, confirmation } = useConfirmation();
  const [formId] = useState(() => crypto.randomUUID());
  const [amountCents, setAmountCents] = useState(0);
  const [typedDescription, setDescription] = useState("");
  const description = typedDescription.trim();
  const [phase, setPhase] = useState<"input" | "qr" | "success">("input");
  const [qrStage, setQrStage] = useState<"generating" | "recording" | "recordFailed" | null>(null);
  const [error, setError] = useState("");
  const [isConfirming, setIsConfirming] = useState(false);
  const pix = useChargeCode({ amountCents, description });
  const operations = useChargeOperation(setError);

  useEffect(() => {
    if (phase === "success" || (amountCents === 0 && !description)) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [phase, amountCents, description]);

  async function generate() {
    if (amountCents <= 0) return;
    haptics.tap();
    const operation = operations.begin({ formId, amountCents, description: description || null });
    setPhase("qr");
    setQrStage("generating");
    pix.setCode("");
    pix.setCopied(false);
    pix.setCopyFailed(false);
    setError("");

    let code: string;
    try {
      code = await generateSelfPixCode({ amountCents, signal: operation.controller.signal });
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      if (!operations.isCurrent(operation)) return;
      setQrStage(null);
      setError(chargeErrorMessage(err));
      haptics.error();
      return;
    }
    if (!operations.isCurrent(operation)) return;
    setQrStage("recording");

    let charge: Charge;
    try {
      charge = await operations.record(operation);
    } catch {
      if (!operations.isCurrent(operation)) return;
      setQrStage("recordFailed");
      haptics.error();
      return;
    }
    if (!operations.isCurrent(operation)) return;
    useAppStore.getState().upsertVendorCharge(charge);
    pix.setCode(code);
    setQrStage(null);
  }

  function close() {
    operations.abandon();
    onClose();
  }

  async function confirmReceived() {
    const operation = operations.currentRef.current;
    if (isConfirming || !operation?.chargeId || !operations.isCurrent(operation) || !pix.code) return;
    setIsConfirming(true);
    try {
      await operations.confirm(operation, operation.chargeId);
      if (!operations.isCurrent(operation)) return;
      onChargeConfirmed?.();
      haptics.success();
      setPhase("success");
    } catch {
      if (!operations.isCurrent(operation)) return;
      setIsConfirming(false);
      toast.error("Erro ao confirmar. Tente novamente.");
      haptics.error();
    }
  }

  function backToInput() {
    if (isConfirming) return;
    operations.abandon();
    setPhase("input");
    pix.setCode("");
    setQrStage(null);
    setError("");
  }

  async function dismiss() {
    if (phase === "success") {
      close();
      return;
    }
    if (isConfirming) return;
    if ((amountCents > 0 || description) && !(await confirm(discardChoice("Descartar esta cobrança?")))) return;
    close();
  }

  return {
    amountCents,
    setAmountCents,
    description,
    typedDescription,
    setDescription,
    phase,
    qrStage,
    error,
    isConfirming,
    confirmation,
    pix,
    generate,
    confirmReceived,
    backToInput,
    dismiss,
    close,
  };
}

export type QuickCharge = ReturnType<typeof useQuickCharge>;

export function isPreparing(charge: QuickCharge): boolean {
  return charge.qrStage === "generating" || charge.qrStage === "recording";
}
