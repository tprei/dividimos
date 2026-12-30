"use client";

import { useCallback, useRef, useState, type ReactNode } from "react";
import toast from "react-hot-toast";
import {
  acceptInvitation,
  declineInvitation,
  readInvitationNetForConsent,
} from "@/groups/application/answer-invitation";
import { invitationOf, type PendingInvitation } from "@/groups/application/group-lists";
import { currentSession } from "@/shared/backend/session";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { useConfirmation, type ConfirmationRequest } from "@/shared/ui/use-confirmation";
import { useAppStore } from "@/store/app-store";

export interface InvitationActions {
  accept: (groupId: string) => Promise<boolean>;
  decline: (groupId: string, onDeclined?: () => void) => Promise<boolean>;
  pendingGroupId: string | null;
  declineDialog: ReactNode;
}

function declineQuestion({ kind, title }: PendingInvitation, netCents: number | null): ConfirmationRequest {
  let description = "Pra entrar depois, você vai precisar de um convite novo.";
  if (kind === "dm") description = "A conversa sai da sua lista.";
  if (netCents === null)
    description = "Não deu pra conferir se você tem saldo em aberto aqui. Dá pra recusar mesmo assim.";
  else if (netCents !== 0) description = "Você tem saldo em aberto aqui. Dá pra recusar mesmo assim.";
  return {
    title: kind === "dm" ? `Recusar a conversa com ${title}?` : `Recusar o convite pra ${title}?`,
    description,
    confirmLabel: "Recusar convite",
    pendingLabel: "Recusando…",
  };
}

export function useInvitationActions(): InvitationActions {
  const [pendingGroupId, setPendingGroupId] = useState<string | null>(null);
  const { confirm, confirmation } = useConfirmation();
  const busy = useRef(false);

  const accept = useCallback(async (groupId: string) => {
    if (busy.current) return false;
    busy.current = true;
    setPendingGroupId(groupId);
    try {
      await acceptInvitation(groupId);
      toast.success("Convite aceito");
      return true;
    } catch (err) {
      toast.error(requestErrorMessage(err));
      return false;
    } finally {
      busy.current = false;
      setPendingGroupId(null);
    }
  }, []);

  const decline = useCallback(
    async (groupId: string, onDeclined?: () => void) => {
      if (busy.current) return false;
      busy.current = true;
      setPendingGroupId(groupId);
      const session = currentSession();
      const netCents = await readInvitationNetForConsent(groupId).finally(() => {
        busy.current = false;
        setPendingGroupId(null);
      });
      const { groups, me } = useAppStore.getState();
      const snapshot = groups[groupId];
      if (!session.isCurrent() || me === null || snapshot === undefined) return false;
      return confirm({
        ...declineQuestion(invitationOf(snapshot, me.id), netCents),
        run: async () => {
          if (!session.isCurrent()) return;
          await declineInvitation(groupId);
          if (!session.isCurrent()) return;
          toast.success("Convite recusado");
          onDeclined?.();
        },
      });
    },
    [confirm],
  );

  return { accept, decline, pendingGroupId, declineDialog: confirmation };
}
