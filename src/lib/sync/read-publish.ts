import type { PageCursor } from "@/types/ledger";

export interface ConversationPageCursors {
  messageBefore: PageCursor | null;
  eventBefore: PageCursor | null;
}
