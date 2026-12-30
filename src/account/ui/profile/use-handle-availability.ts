"use client";

import { useEffect, useRef, useState } from "react";
import { findPersonByHandle } from "@/groups/application/find-person";
import { isValidHandle } from "@/people/domain/handle";

export type HandleAvailability = "checking" | "available" | "taken" | "failed";

const HANDLE_LOOKUP_DEADLINE_MS = 10_000;

interface HandleQuestion {
  handle: string;
  ownHandle: string;
  meId: string;
  active: boolean;
}

async function lookUpHandle(handle: string, meId: string, caller: AbortSignal): Promise<HandleAvailability> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  const deadline = setTimeout(abort, HANDLE_LOOKUP_DEADLINE_MS);
  caller.addEventListener("abort", abort, { once: true });
  try {
    const person = await findPersonByHandle(handle, controller.signal);
    return person !== null && person.id !== meId ? "taken" : "available";
  } catch {
    return "failed";
  } finally {
    clearTimeout(deadline);
    caller.removeEventListener("abort", abort);
  }
}

export function useHandleAvailability({ handle, ownHandle, meId, active }: HandleQuestion) {
  const [check, setCheck] = useState<{ handle: string; status: HandleAvailability } | null>(null);
  const cancelTyped = useRef<(() => void) | null>(null);
  const asked = useRef<{ handle: string; answer: Promise<HandleAvailability> } | null>(null);

  let availability: HandleAvailability = "checking";
  if (handle === ownHandle) availability = "available";
  else if (check?.handle === handle) availability = check.status;

  useEffect(() => {
    if (!active || !isValidHandle(handle) || handle === ownHandle) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void lookUpHandle(handle, meId, controller.signal).then((status) => {
        if (!controller.signal.aborted) setCheck({ handle, status });
      });
    }, 500);
    const cancel = () => {
      clearTimeout(timer);
      controller.abort();
    };
    cancelTyped.current = cancel;
    return cancel;
  }, [active, handle, meId, ownHandle]);

  const checkNow = async (): Promise<HandleAvailability> => {
    if (availability === "available" || availability === "taken") return availability;
    cancelTyped.current?.();
    setCheck(null);
    const question =
      asked.current?.handle === handle
        ? asked.current
        : { handle, answer: lookUpHandle(handle, meId, new AbortController().signal) };
    asked.current = question;
    const status = await question.answer;
    if (asked.current === question) asked.current = null;
    setCheck({ handle, status });
    return status;
  };

  return { availability, checkNow };
}
