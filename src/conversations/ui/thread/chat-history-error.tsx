import type { ChatHistory } from "@/conversations/ui/thread/use-chat-history";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import { SyncErrorState } from "@/shared/ui/sync-error-state";

/** A failed history read. It fills an empty chat and sits above messages that are already there. */
export function ChatHistoryError({ history }: { history: ChatHistory }) {
  if (history.errorCode === null) return null;
  return (
    <div className={history.empty ? "min-h-0 flex-1 overflow-y-auto" : "shrink-0"}>
      <SyncErrorState
        message={requestErrorMessage(new RequestError(history.errorCode))}
        retrying={history.retrying}
        onRetry={history.retry}
      />
    </div>
  );
}
