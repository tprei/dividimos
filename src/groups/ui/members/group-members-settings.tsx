"use client";

import { Archive, ArchiveRestore, LogOut, Trash2 } from "lucide-react";
import { canDeleteGroup, canLeaveGroup, groupArchiveAction } from "@/groups/domain/group-policy";
import type { GroupSnapshot } from "@/groups/domain/group";
import { Button } from "@/shared/ui/button";

interface GroupMembersSettingsProps {
  snapshot: GroupSnapshot;
  meId: string;
  archiving: "archive" | "unarchive" | null;
  onArchive: () => void;
  onDelete: () => void;
  onLeave: () => void;
}

export function GroupMembersSettings({
  snapshot,
  meId,
  archiving,
  onArchive,
  onDelete,
  onLeave,
}: GroupMembersSettingsProps) {
  const archiveAction = groupArchiveAction(snapshot, meId);

  return (
    <>
      {archiveAction !== null && (
        <div className="space-y-2">
          <Button
            variant="outline"
            className="w-full gap-2"
            disabled={archiveAction === "blocked_by_balance"}
            pending={archiving !== null}
            pendingLabel={archiving === "unarchive" ? "Desarquivando…" : "Arquivando…"}
            aria-describedby={archiveAction === "blocked_by_balance" ? "archive-balance-reason" : undefined}
            onClick={onArchive}
          >
            {archiveAction === "unarchive" ? <ArchiveRestore className="size-4" /> : <Archive className="size-4" />}
            {archiveAction === "unarchive" ? "Desarquivar grupo" : "Arquivar grupo"}
          </Button>
          {archiveAction === "blocked_by_balance" && (
            <p id="archive-balance-reason" className="text-center text-sm text-muted-foreground">
              Acerte as contas antes de arquivar.
            </p>
          )}
        </div>
      )}
      {canDeleteGroup(snapshot, meId) ? (
        <Button
          variant="outline"
          onClick={onDelete}
          className="w-full gap-2 border-destructive/30 text-destructive-text hover:bg-destructive/10"
        >
          <Trash2 className="h-4 w-4" />
          Excluir grupo
        </Button>
      ) : (
        canLeaveGroup(snapshot, meId) && (
          <Button
            variant="outline"
            onClick={onLeave}
            className="w-full gap-2 border-destructive/30 text-destructive-text hover:bg-destructive/10"
          >
            <LogOut className="h-4 w-4" />
            Sair do grupo
          </Button>
        )
      )}
    </>
  );
}
