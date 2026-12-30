"use client";

import { Smartphone } from "lucide-react";
import type { DeviceApprovalRow } from "@/keys/infrastructure/device-approval-rpc";
import { haptics } from "@/shared/device/haptics";
import { timeAgo } from "@/shared/kernel/relative-time";
import { Button } from "@/shared/ui/button";

export function ApprovalRow({ approval, onOpen }: { approval: DeviceApprovalRow; onOpen: () => void }) {
  return (
    <li>
      <Button
        type="button"
        variant="ghost"
        className="h-auto min-h-11 w-full justify-start gap-2.5 rounded-xl p-2 text-left"
        aria-label="Novo aparelho quer acessar suas contas"
        onClick={() => {
          haptics.tap();
          onOpen();
        }}
      >
        <Smartphone aria-hidden="true" />
        <span className="min-w-0">
          <span className="block whitespace-normal text-sm font-semibold">Novo aparelho quer acessar suas contas</span>
          <span className="block truncate text-xs text-muted-foreground">
            {approval.deviceLabel}, {timeAgo(approval.createdAt)}
          </span>
        </span>
      </Button>
    </li>
  );
}
