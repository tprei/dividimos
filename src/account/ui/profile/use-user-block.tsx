"use client";

import { useEffect, useState, type JSX } from "react";
import { UserBlockConfirmation } from "@/account/ui/profile/user-block-confirmation";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { blockUser, loadUserBlocks, unblockUser } from "@/account/application/block-person";
import { useAppStore } from "@/store/app-store";
import type { Person } from "@/people/domain/person";

export interface UserBlock {
  blocked: boolean;
  read: { status: "loading" } | { status: "ready" } | { status: "error"; message: string };
  reload: () => void;
  ask: (anchor: HTMLElement | null) => void;
  confirmation: JSX.Element;
}

export function useUserBlock(target: Person): UserBlock {
  const blocked = useAppStore((s) => s.blockedUsers.some((user) => user.id === target.id));
  const [read, setRead] = useState<UserBlock["read"]>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [asking, setAsking] = useState<{ open: boolean; anchor: HTMLElement | null }>({ open: false, anchor: null });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  const close = () => setAsking((current) => ({ ...current, open: false }));

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await (blocked ? unblockUser(target.id) : blockUser(target.id));
      close();
    } catch (cause) {
      setError(requestErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return {
    blocked,
    read,
    reload: () => {
      setRead({ status: "loading" });
      setAttempt((current) => current + 1);
    },
    ask: (anchor) => {
      setError(null);
      setAsking({ open: true, anchor });
    },
    confirmation: (
      <UserBlockConfirmation
        open={asking.open}
        anchor={asking.anchor}
        target={target}
        action={blocked ? "unblock" : "block"}
        busy={busy}
        error={error}
        onCancel={close}
        onConfirm={() => void confirm()}
      />
    ),
  };
}
