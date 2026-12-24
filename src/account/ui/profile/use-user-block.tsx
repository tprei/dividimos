"use client";

import { useEffect, useState, type JSX } from "react";
import toast from "react-hot-toast";
import { blockUser, loadUserBlocks, unblockUser } from "@/account/application/block-person";
import type { Person } from "@/people/domain/person";
import { haptics } from "@/shared/device/haptics";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { useConfirmation } from "@/shared/ui/use-confirmation";
import { useAppStore } from "@/store/app-store";

export interface UserBlock {
  blocked: boolean;
  read: { status: "loading" } | { status: "ready" } | { status: "error"; message: string };
  reload: () => void;
  askToBlock: () => void;
  unblock: () => void;
  unblocking: boolean;
  confirmation: JSX.Element | null;
}

export function useUserBlock(target: Person): UserBlock {
  const blocked = useAppStore((s) => s.blockedUsers.some((user) => user.id === target.id));
  const [read, setRead] = useState<UserBlock["read"]>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [unblocking, setUnblocking] = useState(false);
  const { confirm, confirmation } = useConfirmation();

  useEffect(() => {
    let active = true;
    loadUserBlocks().then(
      () => {
        if (active) setRead({ status: "ready" });
      },
      (cause: unknown) => {
        if (active) setRead({ status: "error", message: requestErrorMessage(cause) });
      },
    );
    return () => {
      active = false;
    };
  }, [attempt]);

  async function unblock() {
    setUnblocking(true);
    try {
      await unblockUser(target.id);
    } catch (cause) {
      haptics.error();
      toast.error(requestErrorMessage(cause));
    } finally {
      setUnblocking(false);
    }
  }

  return {
    blocked,
    read,
    reload: () => {
      setRead({ status: "loading" });
      setAttempt((current) => current + 1);
    },
    askToBlock: () => {
      void confirm({
        title: `Bloquear @${target.handle}?`,
        description:
          "Vocês não conversam, não se convidam nem dividem contas novas, e as mensagens dessa pessoa nos grupos somem pra você. Os saldos ficam como estão, e ela não é avisada.",
        confirmLabel: "Bloquear",
        pendingLabel: "Bloqueando…",
        run: () => blockUser(target.id),
      });
    },
    unblock: () => void unblock(),
    unblocking,
    confirmation,
  };
}
