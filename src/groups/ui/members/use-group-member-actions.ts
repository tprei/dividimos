"use client";

import { useRouter } from "next/navigation";
import { useState, type JSX } from "react";
import toast from "react-hot-toast";
import { archiveGroup, unarchiveGroup } from "@/groups/application/archive-group";
import { deleteGroup } from "@/groups/application/delete-group";
import { leaveGroup } from "@/groups/application/leave-group";
import { removeMember } from "@/groups/application/remove-member";
import type { GroupSnapshot } from "@/groups/domain/group";
import { groupArchiveAction } from "@/groups/domain/group-policy";
import { UNOPENED_GROUP_NAME } from "@/groups/domain/group-snapshot";
import { groupNetCents } from "@/groups/domain/position";
import { haptics } from "@/shared/device/haptics";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { useConfirmation } from "@/shared/ui/use-confirmation";

export interface MemberToRemove {
  userId: string;
  name: string;
  /** Still an unanswered invite. */
  pending: boolean;
}

export interface GroupMemberActions {
  askToRemove: (member: MemberToRemove) => void;
  askToLeave: () => void;
  askToDelete: () => void;
  archiving: "archive" | "unarchive" | null;
  handleArchive: () => Promise<void>;
  confirmation: JSX.Element | null;
}

interface UseGroupMemberActionsArgs {
  snapshot: GroupSnapshot;
  meId: string;
  onDepart: () => void;
  onShowBalances: () => void;
}

export function useGroupMemberActions({
  snapshot,
  meId,
  onDepart,
  onShowBalances,
}: UseGroupMemberActionsArgs): GroupMemberActions {
  const router = useRouter();
  const [archiving, setArchiving] = useState<"archive" | "unarchive" | null>(null);
  const { confirm, confirmation } = useConfirmation();
  const archiveAction = groupArchiveAction(snapshot, meId);
  const { id: groupId, name: groupName } = snapshot.group;
  const named = groupName !== UNOPENED_GROUP_NAME;

  const offerBalances = async (title: string, description: string) => {
    if (await confirm({ title, description, confirmLabel: "Ver saldos", tone: "default" })) onShowBalances();
  };

  const depart = (message: string) => {
    haptics.success();
    toast.success(message);
    onDepart();
    router.replace("/app/groups");
  };

  const askToRemove = ({ userId, name, pending }: MemberToRemove) => {
    if (groupNetCents(snapshot, userId) !== 0) {
      void offerBalances(`${name} ainda tem saldo no grupo`, "Acertem as contas antes de remover.");
      return;
    }
    void confirm({
      title: pending ? `Cancelar o convite de ${name}?` : `Remover ${name} do grupo?`,
      description: pending ? undefined : "Essa pessoa perde o acesso ao grupo.",
      confirmLabel: pending ? "Cancelar convite" : "Remover",
      cancelLabel: pending ? "Voltar" : undefined,
      pendingLabel: pending ? "Cancelando…" : "Removendo…",
      run: async () => {
        await removeMember(groupId, userId);
        haptics.success();
        toast.success(pending ? "Convite cancelado" : "Membro removido");
      },
    });
  };

  const askToLeave = () => {
    if (groupNetCents(snapshot, meId) !== 0) {
      void offerBalances("Você ainda tem saldo no grupo", "Acertem as contas antes de sair.");
      return;
    }
    void confirm({
      title: named ? `Sair de ${groupName}?` : "Sair do grupo?",
      description: "Pra voltar, você precisa de um convite novo.",
      confirmLabel: "Sair do grupo",
      pendingLabel: "Saindo…",
      run: async () => {
        await leaveGroup(groupId);
        depart("Você saiu do grupo.");
      },
    });
  };

  const askToDelete = () => {
    void confirm({
      title: named ? `Excluir ${groupName}?` : "Excluir o grupo?",
      description: "Todo mundo perde o acesso, e não dá pra desfazer.",
      confirmLabel: "Excluir grupo",
      pendingLabel: "Excluindo…",
      run: async () => {
        await deleteGroup(groupId);
        depart("Grupo excluído.");
      },
    });
  };

  const handleArchive = async () => {
    if (archiveAction !== "archive" && archiveAction !== "unarchive") return;
    const action = archiveAction;
    setArchiving(action);
    haptics.tap();
    try {
      if (action === "archive") {
        await archiveGroup(groupId);
        toast.success("Grupo arquivado");
        router.replace("/app/groups");
      } else {
        await unarchiveGroup(groupId);
        toast.success("Grupo desarquivado");
        setArchiving(null);
      }
    } catch (error) {
      setArchiving(null);
      haptics.error();
      toast.error(requestErrorMessage(error));
    }
  };

  return { askToRemove, askToLeave, askToDelete, archiving, handleArchive, confirmation };
}
