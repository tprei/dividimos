"use client";

import { useState } from "react";
import type { PixKeyType } from "@/settlements/domain/pix-key";
import { formatPixKeyInput } from "@/settlements/domain/pix-key-input";
import { haptics } from "@/shared/device/haptics";

export function useOnboardPix() {
  const [type, setType] = useState<PixKeyType>("email");
  const [input, setInput] = useState("");
  const [error, setError] = useState("");
  return {
    type,
    input,
    error,
    setError,
    selectType(next: PixKeyType) {
      haptics.selectionChanged();
      setType(next);
      setInput("");
      setError("");
    },
    change(value: string) {
      setInput(formatPixKeyInput(type, value));
      setError("");
    },
  };
}

export type OnboardPix = ReturnType<typeof useOnboardPix>;
