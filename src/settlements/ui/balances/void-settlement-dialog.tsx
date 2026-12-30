"use client";

import { ArrowRight } from "lucide-react";
import { useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { personIn } from "@/groups/domain/event-names";
import { GroupPersonAvatar } from "@/settlements/ui/balances/group-person-avatar";
import { haptics } from "@/shared/device/haptics";
import { ConfirmationDialog } from "@/shared/ui/confirmation-dialog";
import { Money } from "@/shared/ui/money";
import { useAppStore } from "@/store/app-store";

export interface VoidSettlementDialogProps {
  open: boolean;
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
    <span className="flex min-w-0 items-center gap-2">
      <GroupPersonAvatar person={person} />
      <span className="min-w-0 text-sm font-semibold wrap-anywhere">{label}</span>
    </span>
  );
}

export function VoidSettlementDialog({
  open,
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
    if (open) setSkip(false);
  }

  return (
    <ConfirmationDialog
      open={open}
      title={
        <>
          Desfazer o pagamento de <Money cents={amountCents} size="lg" className="text-lg" />?
        </>
      }
      description="O valor volta pros saldos."
      confirmLabel="Desfazer"
      pending={busy}
      pendingLabel="Desfazendo…"
      onCancel={onCancel}
      onConfirm={() => {
        haptics.impact();
        if (skip) onSkipFutureConfirmations?.();
        onConfirm();
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Party groupId={groupId} id={payerId} />
        <ArrowRight className="size-4 shrink-0 text-muted-foreground" aria-label="pagou para" />
        <Party groupId={groupId} id={recipientId} />
      </div>
      {onSkipFutureConfirmations && (
        <label className="-my-2 flex min-h-11 cursor-pointer items-center gap-3 text-sm">
          <input
            type="checkbox"
            className="size-5 shrink-0 accent-primary"
            checked={skip}
            onChange={(event) => {
              setSkip(event.target.checked);
              haptics.selectionChanged();
            }}
          />
          Não perguntar de novo
        </label>
      )}
    </ConfirmationDialog>
  );
}
