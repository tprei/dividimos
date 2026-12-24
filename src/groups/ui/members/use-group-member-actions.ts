"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import toast from "react-hot-toast";
import { archiveGroup, unarchiveGroup } from "@/groups/application/archive-group";
import { deleteGroup } from "@/groups/application/delete-group";
import { leaveGroup } from "@/groups/application/leave-group";
import { removeMember } from "@/groups/application/remove-member";
import { groupArchiveAction } from "@/groups/domain/group-policy";
import type { GroupSnapshot } from "@/groups/domain/group";
import { haptics } from "@/shared/device/haptics";
import { requestErrorMessage } from "@/shared/kernel/request-error";

export interface MemberRemovalDraft {
  userId: string;
  name: string;
  anchor: HTMLButtonElement;
  pending: boolean;
}

export interface GroupMemberActions {
  confirmRemove: MemberRemovalDraft | null;
  setConfirmRemove: (member: MemberRemovalDraft | null) => void;
  confirmLeave: boolean;
  setConfirmLeave: (open: boolean) => void;
  confirmDelete: boolean;
  setConfirmDelete: (open: boolean) => void;
  removing: boolean;
  leaving: boolean;
  deleting: boolean;
  archiving: "archive" | "unarchive" | null;
  handleRemoveMember: () => Promise<void>;
  handleLeaveGroup: () => Promise<void>;
  handleDeleteGroup: () => Promise<void>;
  handleArchive: () => Promise<void>;
}

interface UseGroupMemberActionsArgs {
  snapshot: GroupSnapshot;
  meId: string;
  onDepart: () => void;
}

export function useGroupMemberActions({ snapshot, meId, onDepart }: UseGroupMemberActionsArgs): GroupMemberActions {
  const router = useRouter();
  const [confirmRemove, setConfirmRemove] = useState<MemberRemovalDraft | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [archiving, setArchiving] = useState<"archive" | "unarchive" | null>(null);
  const archiveAction = groupArchiveAction(snapshot, meId);

  const handleRemoveMember = async () => {
    if (!confirmRemove) return;
    setRemoving(true);
    try {
      await removeMember(snapshot.group.id, confirmRemove.userId);
      haptics.success();
      toast.success(confirmRemove.pending ? "Convite cancelado" : "Membro removido");
      setConfirmRemove(null);
    } catch (e) {
      haptics.error();
      toast.error(requestErrorMessage(e));
    } finally {
      setRemoving(false);
    }
  };

  const handleLeaveGroup = async () => {
    setLeaving(true);
    try {
      await leaveGroup(snapshot.group.id);
      haptics.success();
      toast.success("Você saiu do grupo.");
      onDepart();
      router.replace("/app/groups");
    } catch (e) {
      setLeaving(false);
      haptics.error();
      toast.error(requestErrorMessage(e));
      setConfirmLeave(false);
    }
  };

  const handleDeleteGroup = async () => {
    setDeleting(true);
    try {
      await deleteGroup(snapshot.group.id);
      haptics.success();
      toast.success("Grupo excluído.");
      onDepart();
      router.replace("/app/groups");
    } catch (e) {
      setDeleting(false);
      haptics.error();
      toast.error(requestErrorMessage(e));
      setConfirmDelete(false);
    }
  };

  const handleArchive = async () => {
    if (archiveAction !== "archive" && archiveAction !== "unarchive") return;
    const action = archiveAction;
    setArchiving(action);
    haptics.tap();
    try {
      if (action === "archive") {
        await archiveGroup(snapshot.group.id);
        toast.success("Grupo arquivado");
        router.replace("/app/groups");
      } else {
        await unarchiveGroup(snapshot.group.id);
        toast.success("Grupo desarquivado");
        setArchiving(null);
      }
    } catch (error) {
      setArchiving(null);
      haptics.error();
      toast.error(requestErrorMessage(error));
    }
  };

  return {
    confirmRemove,
    setConfirmRemove,
    confirmLeave,
    setConfirmLeave,
    confirmDelete,
    setConfirmDelete,
    removing,
    leaving,
    deleting,
    archiving,
    handleRemoveMember,
    handleLeaveGroup,
    handleDeleteGroup,
    handleArchive,
  };
}
