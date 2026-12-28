"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import toast from "react-hot-toast";
import { createGroup } from "@/groups/application/create-group";
import { haptics } from "@/shared/device/haptics";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { useKeyStore } from "@/keys/application/keys-store";

export function useCreateGroupForm() {
  const router = useRouter();
  const [newGroupName, setNewGroupName] = useState("");
  const [creating, setCreating] = useState(false);

  const handleCreateGroup = async (formId: string): Promise<void> => {
    const name = newGroupName.trim();
    if (!name || creating) return;
    haptics.tap();
    setCreating(true);
    try {
      const ack = await createGroup(name, formId);
      haptics.success();
      useKeyStore.getState().setBackupOfferGroupId(ack.groupId);
      router.push(`/app/groups/${ack.groupId}`);
    } catch (error) {
      setCreating(false);
      haptics.error();
      toast.error(requestErrorMessage(error));
    }
  };

  return { newGroupName, setNewGroupName, creating, handleCreateGroup };
}
