"use client";

import { RotateCw } from "lucide-react";
import { IconButton } from "@/shared/ui/icon-button";
import { haptics } from "@/shared/device/haptics";

export interface RefreshButtonProps {
  refreshing: boolean;
  onRefresh: () => void;
}

export function RefreshButton({ refreshing, onRefresh }: RefreshButtonProps) {
  return (
    <IconButton
      aria-label={refreshing ? "Atualizando" : "Atualizar"}
      pending={refreshing}
      onClick={() => {
        haptics.tap();
        onRefresh();
      }}
      className="rounded-full"
    >
      <RotateCw className="size-5" aria-hidden="true" />
    </IconButton>
  );
}
