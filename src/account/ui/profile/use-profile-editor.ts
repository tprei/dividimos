"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { updateProfile } from "@/account/application/update-profile";
import { useHandleAvailability, type HandleAvailability } from "@/account/ui/profile/use-handle-availability";
import { isValidHandle } from "@/people/domain/handle";
import type { Me } from "@/people/domain/person";
import { useAutosave, type SaveState } from "@/shared/ui/use-autosave";
import { useAppStore } from "@/store/app-store";

export const PROFILE_NAME_MAX = 80;

interface ProfileEdit {
  name?: string;
  handle?: string;
}

export interface ProfileField {
  value: string;
  state: SaveState;
  problem?: string;
  hint?: string;
  change: (value: string) => void;
  finish: () => void;
  retry: () => void;
}

export interface ProfileEditor {
  name: ProfileField;
  handle: ProfileField;
  progress: "settled" | "waiting" | "stuck";
}

const HANDLE_RULE = "3 a 30 caracteres: letras, números e sublinhados.";

function handleMessages(handle: string, left: boolean, availability: HandleAvailability): Pick<ProfileField, "problem" | "hint"> {
  if (!isValidHandle(handle)) return left ? { problem: HANDLE_RULE } : { hint: HANDLE_RULE };
  switch (availability) {
    case "taken": return { problem: "Esse @ já está em uso." };
    case "checking": return { hint: "Verificando…" };
    case "available": return { hint: `@${handle} está livre` };
    case "failed": return {};
  }
}

export function useProfileEditor(me: Me): ProfileEditor {
  const [typedName, setTypedName] = useState<string | null>(null);
  const [typedHandle, setTypedHandle] = useState<string | null>(null);
  const [handleLeft, setHandleLeft] = useState(false);
  const sent = useRef<ProfileEdit>({});
  const latestHandle = useRef<string | null>(null);

  const name = typedName ?? me.name;
  const handle = typedHandle ?? me.handle;
  const cleanName = name.trim();
  const nameChanged = cleanName !== me.name;
  const handleChanged = handle !== me.handle;
  const { availability, checkNow } = useHandleAvailability({ handle, ownHandle: me.handle, meId: me.id, active: true });
  const autosave = useAutosave<ProfileEdit>(async (edit) => {
    if (useAppStore.getState().me?.id !== me.id) return;
    await updateProfile(edit);
    setTypedName((current) => (current?.trim() === edit.name ? null : current));
    setTypedHandle((current) => (current === edit.handle ? null : current));
  }, { unfinished: nameChanged || handleChanged });
  const nameState = autosave.stateOf("name");
  const handleState = autosave.stateOf("handle");
  const checkFailed = handleChanged && availability === "failed" && handleState.status === "idle";

  const sendName = () => {
    if (cleanName === "" || !nameChanged || sent.current.name === cleanName) return;
    sent.current.name = cleanName;
    autosave.save("name", { name: cleanName });
  };

  const sendHandle = () => {
    if (sent.current.handle === handle) return;
    sent.current.handle = handle;
    autosave.save("handle", { handle });
  };

  const finishHandle = async () => {
    if (handle === "") {
      setTypedHandle(null);
      return;
    }
    setHandleLeft(true);
    if (!handleChanged || !isValidHandle(handle)) return;
    const status = await checkNow();
    if (status === "available" && latestHandle.current === handle) sendHandle();
  };

  const leave = useEffectEvent(() => {
    sendName();
    if (handleChanged && isValidHandle(handle) && availability === "available") sendHandle();
  });
  useEffect(() => () => leave(), []);

  const handleShown: SaveState = checkFailed
    ? { status: "failed", message: "Não conseguimos verificar esse @ agora." }
    : handleState;
  const handleNote = handleChanged && handleState.status !== "failed" ? handleMessages(handle, handleLeft, availability) : {};

  const progress = () => {
    if (nameState.status === "failed" || handleShown.status === "failed" || handleNote.problem !== undefined) return "stuck";
    const saving = nameState.status === "saving" || handleState.status === "saving";
    return saving || nameChanged || handleChanged ? "waiting" : "settled";
  };

  return {
    progress: progress(),
    name: {
      value: name,
      state: nameState,
      change: (value) => {
        setTypedName(value);
        sent.current.name = undefined;
        autosave.forget("name");
      },
      finish: () => {
        if (cleanName === "" || !nameChanged) setTypedName(null);
        sendName();
      },
      retry: () => autosave.retry("name"),
    },
    handle: {
      value: handle,
      state: handleShown,
      ...handleNote,
      change: (value) => {
        const next = value.toLowerCase().replace(/[^a-z0-9_]/g, "");
        latestHandle.current = next;
        setTypedHandle(next);
        setHandleLeft(false);
        sent.current.handle = undefined;
        autosave.forget("handle");
      },
      finish: () => void finishHandle(),
      retry: () => {
        if (checkFailed) void finishHandle();
        else autosave.retry("handle");
      },
    },
  };
}
