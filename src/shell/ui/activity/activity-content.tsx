"use client";

import { motion, useReducedMotion } from "framer-motion";
import { useCallback, useEffect, useMemo, useState } from "react";
import toast from "react-hot-toast";
import { useShallow } from "zustand/react/shallow";
import { selectDisplayedArchivedGroupIds } from "@/groups/application/money-read";
import { displayNames } from "@/people/domain/display-name";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import { popIn, staggerContainer, tapScale } from "@/shared/ui/animations";
import { Button } from "@/shared/ui/button";
import { EmptyState } from "@/shared/ui/empty-state";
import { ActivityCardSkeleton } from "@/shared/ui/skeleton";
import { SyncErrorState } from "@/shared/ui/sync-error-state";
import { selectVisibleActivityEvents } from "@/shell/application/activity-rows";
import { loadActivity } from "@/shell/application/load-activity";
import { groupByDay } from "@/shell/domain/activity-days";
import { newestActivityAt } from "@/shell/domain/unread-activity";
import { useAppStore } from "@/store/app-store";
import { ActivityRow } from "./activity-row";

export function ActivityContent() {
  const hydrated = useAppStore((s) => s.hydrated);
  const items = useAppStore(selectVisibleActivityEvents);
  const oldestId = useAppStore((s) => s.activity.oldestId);
  const complete = useAppStore((s) => s.activity.complete);
  const read = useAppStore(useShallow((s) => s.activity.read));
  const groups = useAppStore(useShallow((s) => s.groups));
  const displayedArchivedGroupIds = useAppStore(selectDisplayedArchivedGroupIds);
  const me = useAppStore((s) => s.me);

  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const reducedMotion = useReducedMotion();
  const actorNames = useMemo(() => displayNames(
    items.flatMap((event) => event.actor ? [event.actor] : []),
    { style: "short", viewerId: me?.id },
  ), [items, me?.id]);
  const days = useMemo(() => groupByDay(items, new Date()), [items]);

  const load = useCallback(() => {
    void loadActivity().catch(() => {
      // The store already carries the failure; the retry control renders it.
    });
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const newestAt = useMemo(() => newestActivityAt(groups, displayedArchivedGroupIds), [groups, displayedArchivedGroupIds]);
  const accountId = me?.id ?? null;

  useEffect(() => {
    // Viewed is recorded only once this account's activity read succeeded and
    // these rows rendered: a failed or pending load has not been seen.
    if (read.status !== "ready" || accountId === null || newestAt === null) return;
    useAppStore.getState().markActivityViewed(accountId, newestAt);
  }, [read.status, accountId, newestAt]);

  const handleLoadMore = useCallback(async () => {
    if (oldestId === null || isLoadingMore) return;
    setIsLoadingMore(true);
    try {
      await loadActivity(oldestId);
    } catch (err) {
      toast.error(requestErrorMessage(err));
    } finally {
      setIsLoadingMore(false);
    }
  }, [oldestId, isLoadingMore]);

  if (
    !hydrated ||
    (items.length === 0 && (read.status === "idle" || read.status === "loading"))
  ) {
    return (
      <div className="mx-auto max-w-lg space-y-4 px-4 py-6 md:max-w-2xl">
        <div className="space-y-3">
          {[1, 2, 3, 4, 5].map((i) => (
            <ActivityCardSkeleton key={i} />
          ))}
        </div>
      </div>
    );
  }

  // A failed first read is not an empty history.
  if (items.length === 0 && read.status === "error") {
    return (
      <div className="mx-auto max-w-lg px-4 py-6 md:max-w-2xl">
        <SyncErrorState
          message={requestErrorMessage(new RequestError(read.code))}
          onRetry={load}
        />
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="mx-auto max-w-lg px-4 py-6 md:max-w-2xl">
        <EmptyState
          miniature="tucano"
          title="Nenhuma atividade ainda"
          description="As atividades dos seus grupos aparecerão aqui."
        />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-lg space-y-6 px-4 py-6 md:max-w-2xl">
      {days.map((day, dayIndex) => (
        <section key={day.label} aria-label={day.label}>
          <h2 className="mb-2 px-3 text-sm font-semibold text-muted-foreground">{day.label}</h2>
          <motion.ul variants={staggerContainer} initial={reducedMotion ? false : "hidden"} animate="visible" className="divide-y divide-border">
            {day.events.map((event, eventIndex) => (
              <motion.li
                key={event.id}
                variants={!reducedMotion && dayIndex === 0 && eventIndex < 6 ? popIn : undefined}
                whileTap={reducedMotion ? undefined : { scale: tapScale.card }}
              >
                <ActivityRow event={event} groups={groups} meId={me?.id} actorLabel={event.actorId ? actorNames.get(event.actorId) : undefined} />
              </motion.li>
            ))}
          </motion.ul>
        </section>
      ))}

      {oldestId !== null && !complete && (
        <div className="pt-2 text-center">
          <Button
            variant="outline"
            size="sm"
            onClick={handleLoadMore}
            pending={isLoadingMore}
            pendingLabel="Carregando…"
            className="w-full"
          >
            Carregar mais
          </Button>
        </div>
      )}
    </div>
  );
}
