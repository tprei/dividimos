import { Archive, ChevronRight } from "lucide-react";
import { ListRow } from "@/shared/ui/list-row";
import { SectionCard } from "@/shared/ui/section-card";
import { UnreadBadge } from "@/shared/ui/unread-badge";

interface ArchivedConversationsLinkProps {
  count: number;
  unreadCount: number;
  onOpen: () => void;
}

export function ArchivedConversationsLink({
  count,
  unreadCount,
  onOpen,
}: ArchivedConversationsLinkProps) {
  return (
    <SectionCard>
      <ListRow
        title="Arquivadas"
        trailingAlign="center"
        onClick={onOpen}
        leading={
          <span className="relative flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <Archive className="size-5" aria-hidden="true" />
            <UnreadBadge count={unreadCount} />
          </span>
        }
        trailing={
          <span className="flex items-center gap-2 text-sm tabular-nums text-muted-foreground">
            {count}
            <ChevronRight className="size-4" aria-hidden="true" />
          </span>
        }
      />
    </SectionCard>
  );
}
