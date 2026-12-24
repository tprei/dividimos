"use client";

import { groupNameOf } from "@/groups/application/group-lists";
import type { GroupSnapshot } from "@/groups/domain/group";
import { UserAvatar } from "@/people/ui/user-avatar";
import { Button } from "@/shared/ui/button";
import { useState } from "react";

export function InvitationRow({
  snapshot,
  meId,
  busy,
  disabled,
  onAccept,
  onDecline,
}: {
  snapshot: GroupSnapshot;
  meId: string;
  busy: boolean;
  disabled: boolean;
  onAccept: () => void;
  onDecline: () => void;
}) {
  const [tappedAction, setTappedAction] = useState<"accept" | "decline" | null>(null);
  const inviter = snapshot.members.find((member) => member.user.id !== meId);
  const name = groupNameOf(snapshot, meId);

  return (
    <li className="flex items-center gap-2.5 rounded-xl bg-muted/40 p-2">
      <UserAvatar
        id={inviter?.user.id ?? snapshot.group.id}
        name={inviter?.user.name ?? snapshot.group.name}
        avatarUrl={inviter?.user.avatarUrl}
        size="sm"
      />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold" title={name}>{name}</p>
        <p className="text-xs text-muted-foreground">
          {snapshot.group.kind === "dm" ? "quer conversar com você" : "Convite pendente"}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <Button
          size="sm"
          variant="ghost"
          className="rounded-full px-2.5 text-xs text-muted-foreground"
          disabled={disabled}
          pending={busy && tappedAction === "decline"}
          pendingLabel="Recusando…"
          onClick={() => {
            setTappedAction("decline");
            onDecline();
          }}
        >
          Recusar
        </Button>
        <Button
          size="sm"
          className="rounded-full px-3 text-xs"
          disabled={disabled}
          pending={busy && tappedAction === "accept"}
          pendingLabel="Aceitando…"
          onClick={() => {
            setTappedAction("accept");
            onAccept();
          }}
        >
          Aceitar
        </Button>
      </div>
    </li>
  );
}
