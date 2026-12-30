"use client";

import { motion, useReducedMotion } from "framer-motion";
import { ArrowDownLeft, ArrowUpRight, CircleCheck, MessagesSquare, type LucideIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import toast from "react-hot-toast";
import { NewConversationButton } from "@/conversations/ui/list/new-conversation-button";
import { ConversationFilterBar } from "@/conversations/ui/list/conversation-filter-bar";
import { ArchivedConversationsLink } from "@/conversations/ui/list/archived-conversations-link";
import { ConversationRowsList } from "@/conversations/ui/list/conversation-rows-list";
import { EmptyState } from "@/shared/ui/empty-state";
import { ScreenHeader } from "@/shared/ui/screen-header";
import { haptics } from "@/shared/device/haptics";
import { useTabSwipe } from "@/shared/device/use-tab-swipe";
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

const FILTER_KEYS = FILTERS.map(({ key }) => key);

export function ConversationsListContent() {
  const me = useMe();
  const archivedView = useSearchParams().get("view") === "archived";
  const sections = useAppStore(selectConversationListSections);
  const lockedGroupIds = useKeyStore((state) => state.lockedGroupIds);
  const rows = archivedView ? sections.archived : sections.active;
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
  const swipe = useTabSwipe({ options: FILTER_KEYS, value: filter, onSwipe: selectFilter });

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
    <div className="mx-auto flex min-h-full w-full max-w-lg flex-col pb-6 md:max-w-2xl">
      <ScreenHeader
        title={archivedView ? "Arquivadas" : "Conversas"}
        subtitle={archivedView ? "Conversas arquivadas" : undefined}
        back={archivedView}
        onBack={() => setArchivedView(false)}
        action={!archivedView && me ? <NewConversationButton inline /> : undefined}
      />
      {rows.length > 0 && (
        <ConversationFilterBar
          query={query}
          onQueryChange={setQuery}
          filter={filter}
          onFilterChange={selectFilter}
          filters={FILTERS}
          reduceMotion={reduceMotion}
        />
      )}

      <motion.div
        className="flex-1 touch-pan-y touch-pinch-zoom space-y-3 px-4 pt-3"
        {...swipe}
      >
        {!archivedView && sections.archived.length > 0 && (
          <ArchivedConversationsLink
            count={sections.archived.length}
            unreadCount={sections.archivedUnreadCount}
            onOpen={() => setArchivedView(true)}
          />
        )}
        {showFilteredEmpty ? (
          <EmptyState
            miniature="lupa"
            title="Nenhuma conversa encontrada"
            actionLabel="Limpar filtros"
            onAction={() => {
              setQuery("");
              selectFilter("all");
            }}
          />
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
        ) : archivedView ? (
          <EmptyState
            miniature="bau"
            title="Nenhuma conversa arquivada"
            actionLabel="Voltar às conversas"
            onAction={() => setArchivedView(false)}
          />
        ) : (
          <EmptyState
            miniature="papo"
            title="Nenhuma conversa"
            description="Converse e divida direto com uma pessoa, sem criar grupo."
          >
            {me && <NewConversationButton inline label="Começar conversa" />}
          </EmptyState>
        )}
      </motion.div>
    </div>
  );
}
