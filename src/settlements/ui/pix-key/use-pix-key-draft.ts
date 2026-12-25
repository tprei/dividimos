"use client";

import { useState } from "react";
import type { PixKeyType } from "@/settlements/domain/pix-key";
import { formatPixKeyInput, readPastedPixKey } from "@/settlements/domain/pix-key-input";

export interface PixKeyDraft {
  type: PixKeyType;
  input: string;
  error: string;
  /** Why a pasted text is still sitting in the field as it came. */
  unread: "cpf-or-phone" | "invalid" | "unknown" | null;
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
  const [tapped, setTapped] = useState<PixKeyType | null>(null);

  function fill(nextType: PixKeyType, nextInput: string, nextUnread: PixKeyDraft["unread"]) {
    setType(nextType);
    setInput(nextInput);
    setUnread(nextUnread);
    setError("");
  }

  function read(text: string, asTapped: PixKeyType | null, typed = false) {
    const key = readPastedPixKey(text, asTapped);
    if (key.kind !== "key") {
      fill(key.kind === "invalid" ? key.type : type, text, key.kind);
      return;
    }
    if (typed && asTapped === null && key.type === "phone" && /^[\d ]+$/.test(text)) {
      fill(type, text, "cpf-or-phone");
      return;
    }
    if (key.type !== asTapped) setTapped(null);
    fill(key.type, formatPixKeyInput(key.type, key.value), null);
  }

  return {
    type,
    input,
    error,
    unread,
    setError,
    selectType(next) {
      setTapped(next);
      if (unread === "cpf-or-phone" && (next === "cpf" || next === "phone")) read(input, next);
      else if (next !== type) fill(next, "", null);
    },
    reset(next) {
      setTapped(null);
      fill(next, "", null);
    },
    change(value) {
      if (unread === null || value === "") fill(type, formatPixKeyInput(type, value), null);
      else read(value, tapped, true);
    },
    paste(text) {
      read(text, tapped);
    },
  };
}
