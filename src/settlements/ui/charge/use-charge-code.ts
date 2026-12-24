"use client";

import { useState } from "react";
import toast from "react-hot-toast";
import { copyText } from "@/shared/device/clipboard";
import { haptics } from "@/shared/device/haptics";
import { shareLink } from "@/shared/device/share";
import { formatBRL } from "@/shared/kernel/cents";

/** The Pix code of a charge, and the two ways of handing it to someone. */
export function useChargeCode({ amountCents, description }: { amountCents: number; description: string }) {
  const [code, setCode] = useState("");
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);

  async function copy() {
    if (!code) return;
    if (await copyText(code)) {
      haptics.success();
      setCopied(true);
      setCopyFailed(false);
      toast.success("Código copiado");
      setTimeout(() => setCopied(false), 2000);
    } else {
      toast.error("Não foi possível copiar. Use o código abaixo para copiar manualmente.");
      haptics.error();
      setCopyFailed(true);
    }
  }

  async function share() {
    haptics.tap();
    const result = await shareLink({
      title: "Cobrança Pix",
      text: `${description ? `${description}\n` : ""}${formatBRL(amountCents)}\n${code}`,
      url: window.location.origin,
    });
    if (result === "shared") haptics.success();
    else if (result === "unsupported") await copy();
  }

  return { code, setCode, copied, setCopied, copyFailed, setCopyFailed, copy, share };
}
