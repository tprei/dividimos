"use client";

import { useState } from "react";
import type { PixKeyType } from "@/settlements/domain/pix-key";
import { formatPixKeyInput, type PastedPixKey, readEditedPixKey, readPastedPixKey } from "@/settlements/domain/pix-key-input";

export interface PixKeyDraft {
  type: PixKeyType;
  input: string;
  error: string;
  /** Why a pasted text is still sitting in the field as it came. */
  unread: "cpf-or-phone" | "unknown" | null;
  setError: (error: string) => void;
  selectType: (type: PixKeyType) => void;
  reset: (type: PixKeyType) => void;
  change: (value: string) => void;
  paste: (text: string) => void;
}

export function usePixKeyDraft(initialType: PixKeyType = "email"): PixKeyDraft {
  const [type, setType] = useState(initialType);
  const [input, setInput] = useState("");
  const [error, setError] = useState("");
  const [unread, setUnread] = useState<PixKeyDraft["unread"]>(null);

  function fill(nextType: PixKeyType, nextInput: string, nextUnread: PixKeyDraft["unread"]) {
    setType(nextType);
    setInput(nextInput);
    setUnread(nextUnread);
    setError("");
  }

  function take(read: PastedPixKey, text: string) {
    if (read.kind === "key") fill(read.type, formatPixKeyInput(read.type, read.value), null);
    else fill(type, text, read.kind);
  }

  function paste(text: string) {
    take(readPastedPixKey(text, type), text);
  }

  return {
    type,
    input,
    error,
    unread,
    setError,
    selectType(next) {
      const answers = unread === "cpf-or-phone" && (next === "cpf" || next === "phone");
      fill(next, answers ? formatPixKeyInput(next, input) : "", null);
    },
    reset(next) {
      fill(next, "", null);
    },
    change(value) {
      if (unread === null || value === "") fill(type, formatPixKeyInput(type, value), null);
      else if (unread === "unknown") take(readEditedPixKey(value, type), value);
      else fill(type, value, readPastedPixKey(value, type).kind === "cpf-or-phone" ? unread : "unknown");
    },
    paste,
  };
}
