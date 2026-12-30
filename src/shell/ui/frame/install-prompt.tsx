"use client";

import { Smartphone } from "lucide-react";
import { useInstall } from "@/shared/device/install";
import { Button } from "@/shared/ui/button";
import { InstallGuide } from "@/shared/ui/install-guide";

export function InstallPrompt() {
  const { browser, guideOpen, setGuideOpen, start, pending } = useInstall();

  if (browser === null) return null;

  return (
    <>
      <Button
        variant="outline"
        pending={pending}
        pendingLabel="Instalando…"
        onClick={() => void start()}
        className="mt-3 flex text-foreground"
      >
        <Smartphone aria-hidden="true" />
        Instalar no celular
      </Button>
      {browser !== "iphone" && <InstallGuide browser={browser} open={guideOpen} onOpenChange={setGuideOpen} />}
    </>
  );
}
