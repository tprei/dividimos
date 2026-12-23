"use client";

import { Archive, ArchiveRestore } from "lucide-react";
import { useState } from "react";
import toast from "react-hot-toast";
import { Button } from "@/components/ui/button";
import { haptics } from "@/hooks/use-haptics";
import { groupArchiveAction } from "@/lib/group-lifecycle";
import { ledgerErrorMessage } from "@/lib/sync/errors";
import { archiveGroup, unarchiveGroup } from "@/lib/sync/mutations-group";
import type { GroupSnapshot } from "@/types/ledger";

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
      toast.error(ledgerErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button variant="outline" size="lg" className="w-full" disabled={busy} onClick={() => void change()}>
      <Icon className="size-4" aria-hidden="true" />
      {archived ? "Desarquivar conversa" : "Arquivar conversa"}
    </Button>
  );
}
