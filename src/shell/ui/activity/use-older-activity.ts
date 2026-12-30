"use client";

import { useCallback, useEffect, useState } from "react";
import { loadActivity } from "@/shell/application/load-activity";
import { useAppStore } from "@/store/app-store";
import { ACTIVITY_READ_KEY, OLDER_ACTIVITY_READ_KEY } from "@/store/read-keys";

/**
 * The events below the ones already read. While none of those can be shown, because they all belong to archived groups,
 * it goes on reading by itself.
 */
export function useOlderActivity({ showsNothing }: { showsNothing: boolean }) {
  const oldestId = useAppStore((s) => s.activity.oldestId);
  const hasMore = useAppStore((s) => s.activity.oldestId !== null && !s.activity.complete);
  const isNewestRead = useAppStore((s) => s.reads[ACTIVITY_READ_KEY]?.status === "ready");
  const lastRead = useAppStore((s) => s.reads[OLDER_ACTIVITY_READ_KEY]);
  const [isLoading, setIsLoading] = useState(false);
  const failureCode = lastRead?.status === "error" && !isLoading ? lastRead.code : null;

  const load = useCallback(async () => {
    if (oldestId === null || isLoading) return;
    setIsLoading(true);
    try {
      await loadActivity(oldestId);
    } finally {
      setIsLoading(false);
    }
  }, [oldestId, isLoading]);

  const search = useCallback(() => {
    void load().catch(() => {
      // The store carries the failure; the retry control renders it.
    });
  }, [load]);

  const isSearching = showsNothing && hasMore && isNewestRead && failureCode === null;
  useEffect(() => {
    if (isSearching) search();
  }, [isSearching, search]);

  return { hasMore, isLoading, failureCode, load, search };
}
