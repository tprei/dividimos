"use client";

import { useState } from "react";
import type { PixKeyType } from "@/settlements/domain/pix-key";
import { formatPixKeyInput } from "@/settlements/domain/pix-key-input";

export interface PixKeyDraft {
  type: PixKeyType;
  input: string;
  error: string;
  setError: (error: string) => void;
  selectType: (type: PixKeyType) => void;
  change: (value: string) => void;
}

export function usePixKeyDraft(initialType: PixKeyType = "email"): PixKeyDraft {
  const [type, setType] = useState(initialType);
  const [input, setInput] = useState("");
  const [error, setError] = useState("");
  return {
    type,
    input,
    error,
    setError,
    selectType(next) {
      setType(next);
      setInput("");
      setError("");
    },
    change(value) {
      setInput(formatPixKeyInput(type, value));
      setError("");
    },
  };
}
