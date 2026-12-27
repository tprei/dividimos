"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { isUnknownOutcome, requestErrorMessage } from "@/shared/kernel/request-error";

export type SaveState =
  | { status: "idle" }
  | { status: "saving" }
  | { status: "saved" }
  | { status: "failed"; message: string };

const IDLE: SaveState = { status: "idle" };
const SAVED_MS = 2_000;

export const AutosaveTargetContext = createContext("account");

const waitingByTarget = new Map<string, Map<string, () => Promise<void>>>();

async function sendInOrder(target: string, field: string, send: () => Promise<void>) {
  const running = waitingByTarget.get(target);
  if (running !== undefined) {
    running.set(field, send);
    return;
  }
  const waiting = new Map([[field, send]]);
  waitingByTarget.set(target, waiting);
  for (const [next, sendNext] of waiting) {
    waiting.delete(next);
    await sendNext();
  }
  waitingByTarget.delete(target);
}

export interface Autosave<Edit> {
  stateOf: (field: string) => SaveState;
  save: (field: string, edit: Edit) => void;
  retry: (field: string) => void;
  forget: (field: string) => void;
}

export interface AutosaveOptions {
  unfinished?: boolean;
  onScreen?: boolean;
}

export function useLastSent() {
  const sent = useRef<string | null>(null);
  const unsure = useRef(false);
  return {
    toSend: (typed: string, saved: string) => {
      if (!unsure.current) return typed === "" || typed === (sent.current ?? saved) ? null : typed;
      const shown = typed === "" ? saved : typed;
      return shown === sent.current ? null : shown;
    },
    remember: (value: string) => {
      sent.current = value;
    },
    settle: (value: string | undefined) => {
      if (value === undefined) return;
      unsure.current = false;
      if (sent.current === value) sent.current = null;
    },
    fail: (value: string | undefined, error: unknown) => {
      if (value !== undefined && isUnknownOutcome(error)) unsure.current = true;
    },
    reset: () => {
      sent.current = null;
    },
    forget: () => {
      sent.current = null;
      unsure.current = false;
    },
  };
}

export function useAutosave<Edit>(
  write: (edit: Edit) => Promise<unknown>,
  { unfinished = false, onScreen = true }: AutosaveOptions = {},
): Autosave<Edit> {
  const target = useContext(AutosaveTargetContext);
  const [states, setStates] = useState<Record<string, SaveState>>({});
  const failed = useRef(new Map<string, Edit>());
  const mounted = useRef(true);
  const seen = useRef(onScreen);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    seen.current = onScreen;
    return () => {
      seen.current = false;
    };
  }, [onScreen]);

  const atRisk = unfinished
    || Object.values(states).some((state) => state.status === "saving" || (onScreen && state.status === "failed"));
  useEffect(() => {
    if (!atRisk) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [atRisk]);

  const show = (field: string, state: SaveState) => {
    if (mounted.current) setStates((current) => ({ ...current, [field]: state }));
  };

  const settle = async (field: string, edit: Edit) => {
    try {
      await write(edit);
    } catch (error) {
      if (waitingByTarget.get(target)?.has(field)) return;
      const message = requestErrorMessage(error);
      failed.current.set(field, edit);
      show(field, { status: "failed", message });
      if (!seen.current) toast.error(message);
      return;
    }
    if (waitingByTarget.get(target)?.has(field)) return;
    const saved: SaveState = { status: "saved" };
    show(field, saved);
    window.setTimeout(() => {
      if (mounted.current) {
        setStates((current) => (current[field] === saved ? { ...current, [field]: IDLE } : current));
      }
    }, SAVED_MS);
  };

  const save = (field: string, edit: Edit) => {
    failed.current.delete(field);
    show(field, { status: "saving" });
    void sendInOrder(target, field, () => settle(field, edit));
  };

  return {
    stateOf: (field) => states[field] ?? IDLE,
    save,
    retry: (field) => {
      const edit = failed.current.get(field);
      if (edit !== undefined) save(field, edit);
    },
    forget: (field) => {
      failed.current.delete(field);
      setStates((current) => (current[field]?.status === "failed" ? { ...current, [field]: IDLE } : current));
    },
  };
}
