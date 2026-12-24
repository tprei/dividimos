"use client";

import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { haptics } from "@/shared/device/haptics";
import { getSnapPoints, getSnapRadius, getSnapStep } from "@/shared/ui/slider-snap";

interface PixSessionOptions {
  open: boolean;
  capCents: number;
  maxCents: number;
}

export function usePixSession({ open, capCents, maxCents }: PixSessionOptions) {
  const lastSnapRef = useRef<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [isSettling, setIsSettling] = useState(false);
  const [showSuccess, setShowSuccess] = useState(false);
  const [settledAmountCents, setSettledAmountCents] = useState(0);
  const [requestedCents, setRequestedCents] = useState(maxCents);
  // Derived, never clamped into state: an optimistic patch that zeroes the
  // ledger mid-write must not eat the user's requested amount on rollback.
  const paymentCents = Math.min(requestedCents, maxCents);
  const [editingAmount, setEditingAmount] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);

  const counterpartySettled = open && !isSettling && !showSuccess && capCents === 0;
  const isFullPayment = paymentCents >= maxCents;
  const isValidAmount = paymentCents > 0;
  const halfCents = Math.ceil(maxCents / 2);
  const qrAmountCents = isValidAmount ? paymentCents : maxCents;

  const sliderMin = maxCents < 100 ? 1 : 100;
  const range = maxCents - sliderMin;
  // Page keys move a tenth of the range (at least one centavo), not a fixed amount.
  const pageStep = Math.max(1, Math.round(range / 10));
  const snapStep = getSnapStep(range);
  const snapRadius = getSnapRadius(snapStep, 1);
  const snapPoints = getSnapPoints(sliderMin, maxCents, []);
  const halfAvailable = maxCents >= 200 && halfCents > sliderMin && halfCents < maxCents;

  const commitAmount = useCallback(() => {
    setEditingAmount(false);
    setRequestedCents((current) =>
      maxCents > 0 ? Math.min(Math.max(current, 1), maxCents) : current,
    );
  }, [maxCents]);

  const handleSliderChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const raw = parseInt(e.target.value);

      let snapped = raw;
      for (const sp of snapPoints) {
        if (Math.abs(raw - sp) <= snapRadius) {
          snapped = sp;
          break;
        }
      }

      const nearestSnap = snapPoints.reduce<number | null>(
        (best, sp) =>
          best === null || Math.abs(raw - sp) < Math.abs(raw - best)
            ? sp
            : best,
        null,
      );
      if (nearestSnap !== null && nearestSnap !== lastSnapRef.current) {
        lastSnapRef.current = nearestSnap;
        haptics.selectionChanged();
      }
      setRequestedCents(snapped);
    },
    [snapPoints, snapRadius],
  );

  const handleSliderKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const current = paymentCents;
    let next: number | null = null;
    switch (e.key) {
      case "ArrowLeft": case "ArrowDown": next = current - 1; break;
      case "ArrowRight": case "ArrowUp": next = current + 1; break;
      case "Home": next = sliderMin; break;
      case "End": next = maxCents; break;
      case "PageDown": next = current - pageStep; break;
      case "PageUp": next = current + pageStep; break;
    }
    if (next === null) return;
    e.preventDefault();
    const clamped = Math.min(maxCents, Math.max(sliderMin, next));
    if (clamped === current) return;
    setRequestedCents(clamped);
    // A held arrow key repeats dozens of times per second; buzz once per burst.
    if (!e.repeat) haptics.selectionChanged();
  };

  const resetOnOpen = useEffectEvent(() => {
    setRequestedCents(maxCents);
    setShowSuccess(false);
    setSettledAmountCents(0);
    setCopied(false);
    setCopyFailed(false);
  });
  const wasOpenRef = useRef(false);
  const settledHapticDoneRef = useRef(false);
  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      settledHapticDoneRef.current = false;
      return;
    }
    if (wasOpenRef.current || isSettling) return;
    wasOpenRef.current = true;
    resetOnOpen();
  }, [maxCents, isSettling, open]);

  useEffect(() => {
    if (!counterpartySettled || settledHapticDoneRef.current) return;
    settledHapticDoneRef.current = true;
    haptics.success();
  }, [counterpartySettled]);

  useEffect(() => {
    if (!open || showSuccess || counterpartySettled || paymentCents === maxCents) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [open, showSuccess, counterpartySettled, paymentCents, maxCents]);

  return {
    copied,
    setCopied,
    isSettling,
    setIsSettling,
    showSuccess,
    setShowSuccess,
    settledAmountCents,
    setSettledAmountCents,
    paymentCents,
    maxCents,
    sliderMin,
    setRequestedCents,
    editingAmount,
    setEditingAmount,
    copyFailed,
    setCopyFailed,
    counterpartySettled,
    isFullPayment,
    isValidAmount,
    halfCents,
    halfAvailable,
    qrAmountCents,
    commitAmount,
    handleSliderChange,
    handleSliderKeyDown,
  };
}

export type PixSession = ReturnType<typeof usePixSession>;
