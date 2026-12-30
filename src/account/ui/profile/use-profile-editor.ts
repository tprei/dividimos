"use client";

import { useEffect, useEffectEvent, useState } from "react";
import toast from "react-hot-toast";
import { updateProfile } from "@/account/application/update-profile";
import { useHandleAvailability, type HandleAvailability } from "@/account/ui/profile/use-handle-availability";
import { isValidHandle } from "@/people/domain/handle";
import type { Me } from "@/people/domain/person";
import { useAutosave, useLastSent, type SaveState } from "@/shared/ui/use-autosave";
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

let latestHandleRequest = 0;

const HANDLE_RULE = "3 a 30 caracteres: letras, números e sublinhados.";

function handleMessages(
  handle: string,
  left: boolean,
  availability: HandleAvailability,
): Pick<ProfileField, "problem" | "hint"> {
  if (!isValidHandle(handle)) return left ? { problem: HANDLE_RULE } : { hint: HANDLE_RULE };
  switch (availability) {
    case "taken":
      return { problem: "Esse @ já está em uso." };
    case "checking":
      return { hint: "Verificando…" };
    case "available":
      return { hint: `@${handle} está livre` };
    case "failed":
      return {};
  }
}

export function useProfileEditor(me: Me): ProfileEditor {
  const [typedName, setTypedName] = useState<string | null>(null);
  const [typedHandle, setTypedHandle] = useState<string | null>(null);
  const [handleLeft, setHandleLeft] = useState(false);
  const sentName = useLastSent();
  const sentHandle = useLastSent();

  const name = typedName ?? me.name;
  const handle = typedHandle ?? me.handle;
  const cleanName = name.trim();
  const nameChanged = cleanName !== me.name;
  const handleChanged = handle !== me.handle;
  const { availability, checkNow } = useHandleAvailability({ handle, ownHandle: me.handle, meId: me.id, active: true });
  const autosave = useAutosave<ProfileEdit>(
    async (edit) => {
      if (useAppStore.getState().me?.id !== me.id) return;
      try {
        await updateProfile(edit);
      } catch (error) {
        sentName.fail(edit.name, error);
        sentHandle.fail(edit.handle, error);
        throw error;
      }
      sentName.settle(edit.name);
      sentHandle.settle(edit.handle);
      setTypedName((current) => (current?.trim() === edit.name ? null : current));
      setTypedHandle((current) => (current === edit.handle ? null : current));
    },
    { unfinished: nameChanged || handleChanged },
  );
  const nameState = autosave.stateOf("name");
  const handleState = autosave.stateOf("handle");
  const checkFailed = handleChanged && availability === "failed" && handleState.status === "idle";

  const sendName = () => {
    const next = sentName.toSend(cleanName, me.name);
    if (next === null) return;
    sentName.remember(next);
    autosave.save("name", { name: next });
  };

  const queueHandle = (next: string) => {
    sentHandle.remember(next);
    latestHandleRequest += 1;
    autosave.save("handle", { handle: next });
  };

  const sendHandle = (typed: string) => {
    const next = sentHandle.toSend(typed, me.handle);
    if (next !== null) queueHandle(next);
  };

  const finishHandle = async () => {
    if (handle === "") setTypedHandle(null);
    if (handle === "" || handle === me.handle) {
      sendHandle(handle);
      return;
    }
    setHandleLeft(true);
    if (sentHandle.toSend(handle, me.handle) === null || !isValidHandle(handle)) return;
    const request = latestHandleRequest;
    const status = await checkNow();
    if (status === "available" && request === latestHandleRequest) sendHandle(handle);
  };

  const sendHandleIfFree = async () => {
    const request = latestHandleRequest;
    const status = await checkNow();
    if (request !== latestHandleRequest || useAppStore.getState().me?.id !== me.id) return;
    if (status === "available") {
      sendHandle(handle);
      return;
    }
    toast.error(
      status === "taken"
        ? `@${handle} já está em uso. Seu @ não mudou.`
        : `Não deu para verificar @${handle}. Seu @ não mudou.`,
    );
    sendHandle("");
  };

  const leave = useEffectEvent(() => {
    sendName();
    if (!isValidHandle(handle)) sendHandle("");
    else if (sentHandle.toSend(handle, me.handle) !== null) void sendHandleIfFree();
  });
  useEffect(() => () => leave(), []);

  const handleShown: SaveState = checkFailed
    ? { status: "failed", message: "Não conseguimos verificar esse @ agora." }
    : handleState;
  const handleNote =
    handleChanged && handleState.status !== "failed" ? handleMessages(handle, handleLeft, availability) : {};

  const progress = () => {
    if (nameState.status === "failed" || handleShown.status === "failed" || handleNote.problem !== undefined)
      return "stuck";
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
        if (nameState.status === "failed") sentName.reset();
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
        latestHandleRequest += 1;
        setTypedHandle(next);
        setHandleLeft(false);
        if (handleState.status === "failed") sentHandle.reset();
        autosave.forget("handle");
      },
      finish: () => void finishHandle(),
      retry: () => {
        if (checkFailed) void finishHandle();
        else queueHandle(handle);
      },
    },
  };
}
