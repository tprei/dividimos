"use client";

import { useState } from "react";
import type { AwaitedGuests } from "@/expenses/domain/group-people";
import type { GroupPeopleProps } from "@/expenses/ui/wizard/group-people";
import { loadGroup } from "@/groups/application/load-group";
import { selectMoneyRead } from "@/groups/application/money-read";
import { logSyncFailure } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";

/** The guests of a group come out of its bills, so they are only known once those were read. */
export function useGroupPeopleRead(
  groupId: string | null,
  awaitedGuests: AwaitedGuests | null,
): GroupPeopleProps["read"] {
  const read = useAppStore((state) => (groupId === null ? "ready" : selectMoneyRead(state, groupId)));
  const [retrying, setRetrying] = useState(false);
  if (groupId === null || read === "ready") return { status: "ready" };
  if (awaitedGuests === "reading" || (read === "loading" && awaitedGuests === null)) return { status: "pending" };
  return {
    status: "failed",
    retrying,
    onRetry: () => {
      setRetrying(true);
      loadGroup(groupId)
        .catch((error: unknown) => logSyncFailure("[expenses] reading the group's guests failed:", error))
        .finally(() => setRetrying(false));
    },
  };
}
