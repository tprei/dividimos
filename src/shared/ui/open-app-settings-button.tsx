"use client";

import { Settings } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { openAppSettings } from "@/shared/device/app-settings";
import { cn } from "@/shared/ui/cn";

export function OpenAppSettingsButton({ className }: { className?: string }) {
  return (
    <Button type="button" variant="outline" size="lg" className={cn("w-full", className)} onClick={openAppSettings}>
      <Settings aria-hidden="true" />
      Abrir Ajustes
    </Button>
  );
}
