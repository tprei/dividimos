"use client";

import { Archive, ArchiveRestore } from "lucide-react";
import { useState } from "react";
import toast from "react-hot-toast";
import { archiveGroup, unarchiveGroup } from "@/groups/application/archive-group";
import type { GroupSnapshot } from "@/groups/domain/group";
import { groupArchiveAction } from "@/groups/domain/group-policy";
import { haptics } from "@/shared/device/haptics";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { Button } from "@/shared/ui/button";

/** Archives the direct conversation from its person page, without the list's swipe. */
export function ConversationArchiveButton({ snapshot, meId }: { snapshot: GroupSnapshot; meId: string }) {
  const [busy, setBusy] = useState(false);
  const action = groupArchiveAction(snapshot, meId);
  if (action === null) return null;
  const archived = action === "unarchive";
  const Icon = archived ? ArchiveRestore : Archive;

  const change = async () => {
    if (action === "blocked_by_balance") {
      haptics.tap();
      toast("Acerte as contas antes de arquivar.");
      return;
    }
    setBusy(true);
    try {
      await (archived ? unarchiveGroup(snapshot.group.id) : archiveGroup(snapshot.group.id));
      haptics.success();
      toast.success(archived ? "Conversa desarquivada" : "Conversa arquivada");
    } catch (error) {
      haptics.error();
      toast.error(requestErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button
      variant="outline"
      size="lg"
      className="w-full"
      pending={busy}
      pendingLabel={archived ? "Desarquivando…" : "Arquivando…"}
      onClick={() => void change()}
    >
      <Icon className="size-4" aria-hidden="true" />
      {archived ? "Desarquivar conversa" : "Arquivar conversa"}
    </Button>
  );
}
