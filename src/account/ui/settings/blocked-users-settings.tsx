"use client";

import { useState } from "react";
import toast from "react-hot-toast";
import { loadUserBlocks, unblockUser } from "@/account/application/block-person";
import { BlockedUsersSection, type BlockedUsersSectionProps } from "@/account/ui/settings/blocked-users-section";
import type { Person } from "@/people/domain/person";
import { haptics } from "@/shared/device/haptics";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";

export function BlockedUsersSettings() {
  const users = useAppStore((s) => s.blockedUsers);
  const bootstrapStatus = useAppStore((s) => s.bootstrapStatus);
  const [retry, setRetry] = useState<{ status: "loading" | "error" | "ready"; error: string | null } | null>(null);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);

  let status: BlockedUsersSectionProps["status"] = "loading";
  if (retry !== null) status = retry.status;
  else if (bootstrapStatus === "ready") status = "ready";
  else if (bootstrapStatus === "error") status = "error";

  async function reload() {
    setRetry({ status: "loading", error: null });
    try {
      await loadUserBlocks();
      setRetry({ status: "ready", error: null });
    } catch (cause) {
      setRetry({ status: "error", error: requestErrorMessage(cause) });
    }
  }

  async function unblock(user: Person) {
    setBusyUserId(user.id);
    try {
      await unblockUser(user.id);
    } catch (cause) {
      haptics.error();
      toast.error(requestErrorMessage(cause));
    } finally {
      setBusyUserId(null);
    }
  }

  return (
    <BlockedUsersSection
      users={users}
      status={status}
      error={retry?.error ?? null}
      busyUserId={busyUserId}
      onRetry={() => void reload()}
      onUnblock={(user) => void unblock(user)}
    />
  );
}
