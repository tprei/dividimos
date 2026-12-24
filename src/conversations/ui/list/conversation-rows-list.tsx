"use client";

import { motion } from "framer-motion";
import { ConversationRow } from "@/conversations/ui/list/conversation-row";
import { SwipeableArchiveRow } from "@/shared/ui/swipeable-archive-row";
import { staggerItem } from "@/shared/ui/animations";
import type { BalanceFilter, ConversationRowData } from "@/conversations/domain/conversation-row";

interface ConversationRowsListProps {
  rows: ConversationRowData[];
  filter: BalanceFilter;
  direction: 1 | -1;
  reduceMotion: boolean | null;
  archivedView: boolean;
  archivingGroupIds: readonly string[];
  onArchiveChange: (groupId: string, archived: boolean) => Promise<void>;
}

export function ConversationRowsList({
  rows,
  filter,
  direction,
  reduceMotion,
  archivedView,
  archivingGroupIds,
  onArchiveChange,
}: ConversationRowsListProps) {
  return (
    <motion.ul
      key={filter}
      variants={{
        hidden: { opacity: 0, x: direction * 24 },
        visible: { opacity: 1, x: 0, transition: { duration: 0.18, ease: "easeOut", staggerChildren: 0.03 } },
      }}
      initial={reduceMotion ? false : "hidden"}
      animate="visible"
      className="divide-y overflow-hidden rounded-2xl border bg-card"
    >
      {rows.map((row) => (
        <motion.li key={row.groupId} variants={reduceMotion ? undefined : staggerItem}>
          <SwipeableArchiveRow
            action={row.archiveAction}
            onArchive={() => void onArchiveChange(row.groupId, true)}
            onUnarchive={() => void onArchiveChange(row.groupId, false)}
          >
            <ConversationRow
              row={row}
              showArchiveWarning={!archivedView && row.archiveAction === "unarchive"}
              archiving={archivingGroupIds.includes(row.groupId)}
            />
          </SwipeableArchiveRow>
        </motion.li>
      ))}
    </motion.ul>
  );
}
