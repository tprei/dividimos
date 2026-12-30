"use client";

import { motion, useReducedMotion } from "framer-motion";
import { Plus } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo } from "react";
import toast from "react-hot-toast";
import { useShallow } from "zustand/react/shallow";
import { selectDisplayedArchivedGroupIds } from "@/groups/application/money-read";
import { IDLE_READ } from "@/shared/kernel/read-state";
import { RequestError, requestErrorMessage, type RequestErrorCode } from "@/shared/kernel/request-error";
import { popIn, staggerContainer } from "@/shared/ui/animations";
import { Button, buttonVariants } from "@/shared/ui/button";
import { EmptyState } from "@/shared/ui/empty-state";
import { SyncErrorState } from "@/shared/ui/sync-error-state";
import { selectMissedEventId, selectVisibleActivityEvents } from "@/shell/application/activity-rows";
import { loadActivity } from "@/shell/application/load-activity";
import { activityDays } from "@/shell/domain/activity-days";
import { newestActivityAt } from "@/shell/domain/unread-activity";
import { useAppStore } from "@/store/app-store";
import { ACTIVITY_READ_KEY } from "@/store/read-keys";
import { ActivityGroupCard } from "./activity-group-card";
import { ActivityListSkeleton } from "./activity-list-skeleton";
import { useOlderActivity } from "./use-older-activity";

function ActivityFailure({ code, onRetry }: { code: RequestErrorCode; onRetry: () => void }) {
  return (
    <div className="mx-auto max-w-lg px-4 md:max-w-2xl">
      <SyncErrorState message={requestErrorMessage(new RequestError(code))} onRetry={onRetry} />
    </div>
  );
}

export function ActivityContent() {
  const hydrated = useAppStore((s) => s.hydrated);
  const items = useAppStore(selectVisibleActivityEvents);
  const read = useAppStore((s) => s.reads[ACTIVITY_READ_KEY] ?? IDLE_READ);
  const groups = useAppStore(useShallow((s) => s.groups));
  const displayedArchivedGroupIds = useAppStore(selectDisplayedArchivedGroupIds);
  const missedEventId = useAppStore(selectMissedEventId);
  const me = useAppStore((s) => s.me);

  const older = useOlderActivity({ showsNothing: items.length === 0 });
  const reducedMotion = useReducedMotion();
  const days = useMemo(() => activityDays(items, new Date()), [items]);
  const ledgerVoidedIds = useMemo(
    () => Object.values(groups).flatMap((group) => group.voidedSettlementIds ?? []),
    [groups],
  );
  const voidedIds = useMemo(
    () =>
      new Set([
        ...ledgerVoidedIds,
        ...items.flatMap(({ kind, settlementId }) =>
          kind === "settlement_voided" && settlementId !== null ? [settlementId] : [],
        ),
      ]),
    [items, ledgerVoidedIds],
  );

  const load = useCallback(() => {
    void loadActivity().catch(() => {
      // The store already carries the failure; the retry control renders it.
    });
  }, []);

  useEffect(() => {
    if (missedEventId !== null) load();
  }, [load, missedEventId]);

  useEffect(() => {
    // The effect above already reads when an event was missed.
    if (selectMissedEventId(useAppStore.getState()) === null) load();
  }, [load, ledgerVoidedIds.length]);

  const newestAt = useMemo(
    () => newestActivityAt(groups, displayedArchivedGroupIds),
    [groups, displayedArchivedGroupIds],
  );
  const accountId = me?.id ?? null;

  useEffect(() => {
    // Viewed is recorded only once this account's activity read succeeded and
    // these rows rendered: a failed or pending load has not been seen, and
    // neither has an event that load missed.
    if (read.status !== "ready" || missedEventId !== null || accountId === null || newestAt === null) return;
    useAppStore.getState().markActivityViewed(accountId, newestAt);
  }, [read.status, missedEventId, accountId, newestAt]);

  const handleLoadMore = () => {
    older.load().catch((err: unknown) => toast.error(requestErrorMessage(err)));
  };

  if (!hydrated || (items.length === 0 && (read.status === "idle" || read.status === "loading"))) {
    return <ActivityListSkeleton />;
  }

  // A failed first read is not an empty history.
  if (items.length === 0 && read.status === "error") return <ActivityFailure code={read.code} onRetry={load} />;

  // Neither are events that all belong to archived groups, with others still to be read below them.
  if (items.length === 0 && older.hasMore) {
    if (older.failureCode === null) return <ActivityListSkeleton />;
    return <ActivityFailure code={older.failureCode} onRetry={older.search} />;
  }

  if (items.length === 0) {
    return (
      <div className="mx-auto max-w-lg px-4 md:max-w-2xl">
        <EmptyState
          miniature="tucano"
          title="Nenhuma atividade ainda"
          description="Contas e pagamentos dos seus grupos aparecem aqui."
        >
          <Link href="/app/bill/new" className={buttonVariants()}>
            <Plus aria-hidden="true" />
            Nova conta
          </Link>
        </EmptyState>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-lg space-y-6 px-4 pt-2 pb-6 md:max-w-2xl">
      {days.map((day, dayIndex) => (
        <section key={day.label} aria-label={day.label} className="space-y-3">
          <h2 className="text-base leading-6 font-bold">{day.label}</h2>
          <motion.div
            variants={staggerContainer}
            initial={reducedMotion ? false : "hidden"}
            animate="visible"
            className="space-y-3"
          >
            {day.groups.map(({ groupId, rows }, index) => (
              <motion.div key={groupId} variants={!reducedMotion && dayIndex === 0 && index < 4 ? popIn : undefined}>
                <ActivityGroupCard
                  groupId={groupId}
                  rows={rows}
                  groups={groups}
                  meId={me?.id ?? ""}
                  voidedIds={voidedIds}
                />
              </motion.div>
            ))}
          </motion.div>
        </section>
      ))}

      {older.hasMore && (
        <div className="pt-2 text-center">
          <Button
            variant="outline"
            size="sm"
            onClick={handleLoadMore}
            pending={older.isLoading}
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
