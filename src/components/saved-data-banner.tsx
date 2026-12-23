"use client";

import { useEffect, useState } from "react";
import { BrandMark } from "@/components/shared/brand-mark";
import { Button } from "@/components/ui/button";

const RECOVERED_MS = 1_400;

export interface SavedDataBannerProps {
  status: "idle" | "loading" | "ready" | "error";
  onRetry: () => void;
}

export function SavedDataBanner({ status, onRetry }: SavedDataBannerProps) {
  const [phase, setPhase] = useState<"hidden" | "failed" | "recovered">("hidden");
  if (status === "error" && phase !== "failed") setPhase("failed");
  if (status === "ready" && phase === "failed") setPhase("recovered");

  useEffect(() => {
    if (phase !== "recovered") return;
    const timer = window.setTimeout(() => setPhase("hidden"), RECOVERED_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);

  if (phase === "hidden") return null;

  const retrying = phase === "failed" && status !== "error";
  let mark: "offline" | "working" | "done" = "offline";
  let message = "Mostrando dados salvos.";
  if (phase === "recovered") {
    mark = "done";
    message = "Tudo em dia.";
  } else if (retrying) {
    mark = "working";
    message = "Atualizando…";
  }

  return (
    <div
      role={mark === "offline" ? "alert" : "status"}
      className="flex min-h-11 items-center justify-center gap-2 border-b border-border/50 bg-muted/30 px-4"
    >
      <BrandMark from="logo" state={mark} className="size-6" />
      <span className="text-xs text-muted-foreground">{message}</span>
      {mark === "offline" && (
        <Button variant="link" size="sm" className="-mx-1 text-xs" onClick={onRetry}>
          Tentar novamente
        </Button>
      )}
    </div>
  );
}
