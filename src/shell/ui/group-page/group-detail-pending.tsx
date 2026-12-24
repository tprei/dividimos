"use client";

import { Users } from "lucide-react";
import type { ReactNode } from "react";
import { ScreenHeader } from "@/shared/ui/screen-header";
import { Button } from "@/shared/ui/button";

export function GroupDetailPending({
  groupName,
  groupAvatar,
  inviterName,
  busy,
  action,
  onBack,
  onAccept,
  onDecline,
  declineDialog,
}: {
  groupName: string;
  groupAvatar: ReactNode;
  inviterName: string;
  busy: boolean;
  action: "accept" | "decline" | null;
  onBack: () => void;
  onAccept: () => void;
  onDecline: () => void;
  declineDialog: ReactNode;
}) {
  return (
    <div className="mx-auto flex min-h-[calc(100dvh-9rem)] max-w-lg flex-col px-4 py-6">
      <ScreenHeader
        back
        leading={groupAvatar}
        title={groupName}
        onBack={onBack}
      />
      <div className="my-auto">
        <div className="mt-5 rounded-2xl gradient-primary p-5 text-gradient-foreground shadow-lg shadow-primary/20">
          <p className="text-sm text-gradient-foreground/80">Convite para o grupo</p>
          <p className="mt-2 text-2xl font-bold">{groupName}</p>
          <div className="mt-3 flex gap-4 text-sm text-gradient-foreground/80">
            <span className="flex items-center gap-1">
              <Users className="size-3.5" />
              Convite de {inviterName}
            </span>
          </div>
        </div>
        <div className="mt-3 rounded-2xl border bg-card p-4 text-sm">
          {inviterName} convidou você para este grupo. Aceite para participar da conversa e dos acertos.
        </div>
        <div className="mt-3 flex gap-2">
          <Button
            variant="outline"
            className="flex-1 rounded-lg"
            disabled={busy}
            pending={action === "decline"}
            pendingLabel="Recusando…"
            onClick={onDecline}
          >
            Recusar
          </Button>
          <Button
            className="flex-1 rounded-lg"
            disabled={busy}
            pending={action === "accept"}
            pendingLabel="Aceitando…"
            onClick={onAccept}
          >
            Aceitar
          </Button>
        </div>
      </div>

      {declineDialog}
    </div>
  );
}
