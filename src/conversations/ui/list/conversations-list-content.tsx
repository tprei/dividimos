"use client";

import { motion, useReducedMotion, type PanInfo } from "framer-motion";
import { Archive, ArrowDownLeft, ArrowUpRight, CircleCheck, MessageSquare, MessagesSquare, type LucideIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import toast from "react-hot-toast";
import { NewConversationButton } from "@/conversations/ui/list/new-conversation-button";
import { ConversationFilterBar } from "@/conversations/ui/list/conversation-filter-bar";
import { ArchivedConversationsLink } from "@/conversations/ui/list/archived-conversations-link";
import { ConversationRowsList } from "@/conversations/ui/list/conversation-rows-list";
import { EmptyState } from "@/shared/ui/empty-state";
import { ScreenHeader } from "@/shared/ui/screen-header";
import { Button } from "@/shared/ui/button";
import { haptics } from "@/shared/device/haptics";
import {
  matchesFilter,
  matchesQuery,
  type BalanceFilter,
} from "@/conversations/domain/conversation-row";
import { watchConversationList } from "@/conversations/application/live-chat";
import { archiveGroup, unarchiveGroup } from "@/groups/application/archive-group";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { useMe } from "@/people/ui/use-me";
import { useAppStore } from "@/store/app-store";
import { useKeyStore } from "@/keys/application/keys-store";
import { selectConversationListSections } from "@/conversations/application/conversation-rows";

const FILTERS: Array<{ key: BalanceFilter; label: string; icon: LucideIcon; tone: string }> = [
  { key: "all", label: "Todas", icon: MessagesSquare, tone: "" },
  { key: "owes", label: "A pagar", icon: ArrowUpRight, tone: "text-destructive-text" },
  { key: "owed", label: "A receber", icon: ArrowDownLeft, tone: "text-success-text" },
  { key: "none", label: "Em dia", icon: CircleCheck, tone: "" },
];

const SWIPE_DISTANCE_PX = 56;
const SWIPE_VELOCITY_PX = 400;

export function swipeTarget(current: BalanceFilter, info: Pick<PanInfo, "offset" | "velocity">): BalanceFilter | null {
  const { offset, velocity } = info;
  if (Math.abs(offset.x) < Math.abs(offset.y) * 1.5) return null;
  if (Math.abs(offset.x) < SWIPE_DISTANCE_PX && Math.abs(velocity.x) < SWIPE_VELOCITY_PX) return null;
  const index = FILTERS.findIndex(({ key }) => key === current);
  const next = FILTERS[index + (offset.x < 0 ? 1 : -1)];
  return next ? next.key : null;
}

export function ConversationsListContent() {
  const me = useMe();
  const archivedView = useSearchParams().get("view") === "archived";
  const sections = useAppStore(selectConversationListSections);
  const lockedGroupIds = useKeyStore((state) => state.lockedGroupIds);
  const rows = archivedView ? sections.archived : sections.active;
  const panStartedInRow = useRef(false);
  const reduceMotion = useReducedMotion();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<BalanceFilter>("all");
  const [direction, setDirection] = useState<1 | -1>(1);
  const [archivingGroupIds, setArchivingGroupIds] = useState<readonly string[]>([]);

  const setArchivedView = (show: boolean) => {
    const url = new URL(window.location.href);
    if (show) {
      url.searchParams.set("view", "archived");
      window.history.pushState({ archivedConversations: true }, "", `${url.pathname}${url.search}`);
    } else if (window.history.state?.archivedConversations === true) {
      window.history.back();
    } else {
      url.searchParams.delete("view");
      window.history.replaceState(null, "", `${url.pathname}${url.search}`);
    }
  };

  const changeArchive = async (groupId: string, archived: boolean) => {
    setArchivingGroupIds((ids) => [...ids, groupId]);
    try {
      await (archived ? archiveGroup(groupId) : unarchiveGroup(groupId));
      toast.success(archived ? "Conversa arquivada" : "Conversa desarquivada");
    } catch (error) {
      haptics.error();
      toast.error(requestErrorMessage(error));
    } finally {
      setArchivingGroupIds((ids) => ids.filter((id) => id !== groupId));
    }
  };

  const selectFilter = (next: BalanceFilter) => {
    if (next === filter) return;
    const from = FILTERS.findIndex(({ key }) => key === filter);
    const to = FILTERS.findIndex(({ key }) => key === next);
    setDirection(to > from ? 1 : -1);
    setFilter(next);
    haptics.selectionChanged();
  };

  const visibleRows = useMemo(
    () =>
      rows.filter(
        (row) =>
          matchesQuery(query, row) &&
          (filter === "all" ||
            (!lockedGroupIds.includes(row.groupId) && matchesFilter(filter, row.netCents))),
      ),
    [filter, lockedGroupIds, query, rows],
  );
  const hasFilters = query.trim().length > 0 || filter !== "all";
  const showFilteredEmpty = rows.length > 0 && visibleRows.length === 0 && hasFilters;

  const meId = me?.id;
  const chatGroupKey = useMemo(
    () =>
      rows
        .filter((row) => row.viewerAccepted)
        .map((row) => row.groupId)
        .sort()
        .join(","),
    [rows],
  );

  useEffect(() => {
    if (!meId || chatGroupKey === "") return undefined;
    return watchConversationList(chatGroupKey.split(","));
  }, [meId, chatGroupKey]);

  return (
    <div className="mx-auto max-w-lg pb-6 md:max-w-2xl">
      <ScreenHeader
        title={archivedView ? "Arquivadas" : "Conversas"}
        subtitle={archivedView ? "Conversas arquivadas" : undefined}
        back={archivedView}
        onBack={() => setArchivedView(false)}
        action={!archivedView && me ? <NewConversationButton inline /> : undefined}
      />
      <ConversationFilterBar
        query={query}
        onQueryChange={setQuery}
        filter={filter}
        onFilterChange={selectFilter}
        filters={FILTERS}
        reduceMotion={reduceMotion}
      />

      <motion.div
        className="min-h-[50dvh] touch-pan-y space-y-3 px-4 pt-3"
        onPanStart={(event) => {
          panStartedInRow.current = event.target instanceof Element && event.target.closest("[data-swipe-row]") !== null;
        }}
        onPanEnd={(_, info) => {
          if (panStartedInRow.current) return;
          const next = swipeTarget(filter, info);
          if (next) selectFilter(next);
        }}
      >
        {!archivedView && sections.archived.length > 0 && (
          <ArchivedConversationsLink
            count={sections.archived.length}
            unreadCount={sections.archivedUnreadCount}
            onOpen={() => setArchivedView(true)}
          />
        )}
        {showFilteredEmpty ? (
          <div className="flex flex-col items-center gap-3 py-10 text-center">
            <p className="text-sm text-muted-foreground">Nenhuma conversa encontrada</p>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setQuery("");
                selectFilter("all");
              }}
            >
              Limpar filtros
            </Button>
          </div>
        ) : visibleRows.length > 0 ? (
          <ConversationRowsList
            rows={visibleRows}
            filter={filter}
            direction={direction}
            reduceMotion={reduceMotion}
            archivedView={archivedView}
            archivingGroupIds={archivingGroupIds}
            onArchiveChange={changeArchive}
          />
        ) : (
          <div className="flex flex-col items-center">
            <EmptyState
              icon={archivedView ? Archive : MessageSquare}
              title={archivedView ? "Nenhuma conversa arquivada" : "Nenhuma conversa"}
              description={archivedView ? "As conversas que você arquivar ficam aqui." : "Conversas aparecem quando você divide contas diretamente com alguém."}
            />
            {!archivedView && me && <NewConversationButton inline label="Começar conversa" />}
          </div>
        )}
      </motion.div>
    </div>
  );
}
