"use client";

import { useState } from "react";
import { ArrowRight } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { personIn } from "@/groups/domain/event-names";
import { GroupPersonAvatar } from "@/settlements/ui/balances/group-person-avatar";
import { haptics } from "@/shared/device/haptics";
import { Button } from "@/shared/ui/button";
import { Money } from "@/shared/ui/money";
import { Popover, PopoverContent, PopoverTitle } from "@/shared/ui/popover";
import { useAppStore } from "@/store/app-store";

export interface VoidSettlementDialogProps {
  open: boolean;
  anchor: HTMLElement | null;
  amountCents: number;
  groupId: string;
  payerId: string | null;
  recipientId: string | null;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  onSkipFutureConfirmations?: () => void;
}

function Party({ groupId, id }: { groupId: string; id: string | null }) {
  const person = useAppStore(useShallow((s) => (id === null ? null : personIn(s.groups[groupId], id))));
  const isMe = useAppStore((s) => id !== null && s.me?.id === id);
  if (person === null) return <span className="text-sm font-semibold">Alguém</span>;
  const label = isMe ? "Você" : person.name;
  return (
    <>
      <GroupPersonAvatar person={person} />
      <span title={label} className="min-w-0 truncate text-sm font-semibold">{label}</span>
    </>
  );
}

export function VoidSettlementDialog({
  open,
  anchor,
  amountCents,
  groupId,
  payerId,
  recipientId,
  busy,
  onCancel,
  onConfirm,
  onSkipFutureConfirmations,
}: VoidSettlementDialogProps) {
  const [skip, setSkip] = useState(false);
  const [prevOpen, setPrevOpen] = useState(open);

  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setSkip(false);
    }
  }

  return (
    <Popover
      open={open}
      dismissable={!busy}
      onOpenChange={(o) => {
        if (!o && !busy) onCancel();
      }}
    >
      <PopoverContent anchor={anchor}>
        <PopoverTitle>
          Desfazer pagamento de <Money cents={amountCents} />?
        </PopoverTitle>

        <div className="rounded-xl border bg-card p-3">
          <div className="flex items-center justify-center gap-2">
            <Party groupId={groupId} id={payerId} />
            <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-label="pagou para" />
            <Party groupId={groupId} id={recipientId} />
          </div>
        </div>


        {onSkipFutureConfirmations && (
          <label className="flex min-h-11 items-center gap-3 text-sm cursor-pointer">
            <input
              type="checkbox"
              className="h-4 w-4 accent-primary"
              checked={skip}
              onChange={(e) => { setSkip(e.target.checked); haptics.selectionChanged(); }}
            />
            Não perguntar de novo
          </label>
        )}

        <div>
          <Button
            variant="destructive"
            onClick={() => {
              haptics.tap();
              if (skip) {
                onSkipFutureConfirmations?.();
              }
              onConfirm();
            }}
            pending={busy}
            pendingLabel="Desfazendo…"
            className="min-h-11 w-full rounded-lg"
          >
            Desfazer
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
