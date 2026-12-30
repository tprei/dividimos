"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { openPixCode, PixRequestError, type PixCodeFor } from "@/settlements/application/pix-keys";
import { selectMoneyPending, selectMoneyRead } from "@/groups/application/money-read";
import { useAppStore } from "@/store/app-store";

export type PixCodeFailure =
  | { status: "missing-key-recipient" }
  | { status: "missing-key-owner" }
  | { status: "error"; reason: "session" | "denied" | "rate-limited" | "invalid" | "unavailable" };

export type PixCodeState = { status: "loading" } | { status: "ready"; code: string } | PixCodeFailure;

type KeyState = { status: "loading" } | { status: "open"; codeFor: PixCodeFor } | PixCodeFailure;

/** How long the group may keep catching up before the person hears that something is wrong. */
const CATCH_UP_MS = 3000;

function failureFrom(error: unknown): PixCodeFailure {
  if (!(error instanceof PixRequestError)) return { status: "error", reason: "unavailable" };
  switch (error.status) {
    case 400:
      return { status: "error", reason: "invalid" };
    case 401:
      return { status: "error", reason: "session" };
    case 403:
      return { status: "error", reason: "denied" };
    case 429:
      return { status: "error", reason: "rate-limited" };
    case 404:
      return { status: /^voce nao tem/i.test(error.message) ? "missing-key-owner" : "missing-key-recipient" };
    default:
      return { status: "error", reason: "unavailable" };
  }
}

/**
 * The Pix code for an amount that may keep changing. The key is read once when
 * the screen opens, so a new amount only rebuilds the code on the device.
 */
export function usePixCode({
  groupId,
  recipientUserId,
  amountCents,
  forBill,
}: {
  groupId: string;
  recipientUserId: string;
  amountCents: number;
  forBill: boolean;
}): { pix: PixCodeState; retry: () => void } {
  const catchingUp = useAppStore(
    (state) => selectMoneyRead(state, groupId) === "loading" || selectMoneyPending(state, groupId),
  );
  const [key, setKey] = useState<KeyState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const finish = (next: KeyState) => {
      if (!controller.signal.aborted) setKey(next);
    };
    const timer = setTimeout(
      () => {
        openPixCode({ groupId, recipientUserId, forBill, signal: controller.signal }).then(
          (codeFor) => finish({ status: "open", codeFor }),
          (error: unknown) => finish(failureFrom(error)),
        );
      },
      catchingUp ? CATCH_UP_MS : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [groupId, recipientUserId, forBill, catchingUp, attempt]);

  const retry = useCallback(() => {
    setKey({ status: "loading" });
    setAttempt((current) => current + 1);
  }, []);

  const pix = useMemo<PixCodeState>(() => {
    if (key.status !== "open") return key;
    if (catchingUp || amountCents <= 0) return { status: "loading" };
    try {
      return { status: "ready", code: key.codeFor(amountCents) };
    } catch (error) {
      return failureFrom(error);
    }
  }, [key, catchingUp, amountCents]);

  return { pix, retry };
}
