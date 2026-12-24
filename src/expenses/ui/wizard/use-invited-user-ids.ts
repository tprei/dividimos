"use client";

import { useMemo } from "react";
import { useAppStore } from "@/store/app-store";
import { useDraftStore } from "@/expenses/application/draft-store";

export function useInvitedUserIds(): ReadonlySet<string> {
  const groupId = useDraftStore((state) => state.expense?.groupId);
  const members = useAppStore((state) =>
    groupId ? state.groups[groupId]?.members : undefined,
  );
  return useMemo(() => {
    const ids = new Set<string>();
    for (const member of members ?? []) {
      if (member.status === "invited") ids.add(member.userId);
    }
    return ids;
  }, [members]);
}
