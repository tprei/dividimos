"use client";

import { Smartphone } from "lucide-react";
import { useInstall } from "@/shared/device/install";
import { IconButton } from "@/shared/ui/icon-button";
import { InstallGuide } from "@/shared/ui/install-guide";

export function InstallPrompt() {
  const { browser, guideOpen, setGuideOpen, start } = useInstall();

  if (browser === null) return null;

  return (
    <>
      <IconButton aria-label="Instalar no celular" onClick={() => void start()} className="rounded-full">
        <Smartphone className="size-5" aria-hidden="true" />
      </IconButton>
      <InstallGuide browser={browser} open={guideOpen} onOpenChange={setGuideOpen} />
    </>
  );
}
