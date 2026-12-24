"use client";

import { useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { requestErrorMessage } from "@/shared/kernel/request-error";

export type SaveState =
  | { status: "idle" }
  | { status: "saving" }
  | { status: "saved" }
  | { status: "failed"; message: string };

const IDLE: SaveState = { status: "idle" };
const SAVED_MS = 2_000;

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
  return {
    latest: (saved: string) => sent.current ?? saved,
    remember: (value: string) => {
      sent.current = value;
    },
    settle: (value: string | undefined) => {
      if (sent.current === value) sent.current = null;
    },
    reset: () => {
      sent.current = null;
    },
  };
}

export function useAutosave<Edit>(
  write: (edit: Edit) => Promise<unknown>,
  { unfinished = false, onScreen = true }: AutosaveOptions = {},
): Autosave<Edit> {
  const [states, setStates] = useState<Record<string, SaveState>>({});
  const queue = useRef(new Map<string, Edit>());
  const failed = useRef(new Map<string, Edit>());
  const running = useRef(false);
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
      if (queue.current.has(field)) return;
      const message = requestErrorMessage(error);
      failed.current.set(field, edit);
      show(field, { status: "failed", message });
      if (!seen.current) toast.error(message);
      return;
    }
    if (queue.current.has(field)) return;
    const saved: SaveState = { status: "saved" };
    show(field, saved);
    window.setTimeout(() => {
      if (mounted.current) {
        setStates((current) => (current[field] === saved ? { ...current, [field]: IDLE } : current));
      }
    }, SAVED_MS);
  };

  const drain = async () => {
    if (running.current) return;
    running.current = true;
    for (const [field, edit] of queue.current) {
      queue.current.delete(field);
      await settle(field, edit);
    }
    running.current = false;
  };

  const save = (field: string, edit: Edit) => {
    failed.current.delete(field);
    queue.current.set(field, edit);
    show(field, { status: "saving" });
    void drain();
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
