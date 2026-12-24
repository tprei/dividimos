import { useCallback, useEffect, useRef } from "react";
import { getAuthGeneration } from "@/shared/backend/session";
import { abandonChatDraft, isChatDraftRevoked } from "@/conversations/application/send-message";

interface DraftAttempt {
  clientId: string;
  content: string;
  generation: number;
}

/**
 * One message id per composer draft. The send facade keeps one prepared
 * sealed envelope per (group, client id), so reusing the id after an unknown
 * outcome replays exactly that envelope. A semantic edit, a delivered send or
 * a lost scope retires the old draft before a new id is minted, so a stale
 * envelope is never replayed against new text. A revoked draft gets the same
 * treatment: the server may already hold its envelope under that id.
 */
export function useDraftMessageId(scope: string) {
  const attemptRef = useRef<DraftAttempt | null>(null);

  const abandon = useCallback((attempt: DraftAttempt): void => {
    attemptRef.current = null;
    abandonChatDraft(scope, attempt.clientId);
  }, [scope]);

  const messageIdFor = useCallback((content: string): string => {
    const generation = getAuthGeneration();
    const attempt = attemptRef.current;
    if (
      attempt !== null && attempt.content === content && attempt.generation === generation &&
      !isChatDraftRevoked(scope, attempt.clientId)
    ) {
      return attempt.clientId;
    }
    if (attempt !== null) abandon(attempt);
    const clientId = crypto.randomUUID();
    attemptRef.current = { clientId, content, generation };
    return clientId;
  }, [abandon, scope]);

  const draftEdited = useCallback((content: string): void => {
    const attempt = attemptRef.current;
    if (attempt !== null && attempt.content !== content) abandon(attempt);
  }, [abandon]);

  const draftSent = useCallback((): void => {
    // The facade released the draft when it published the acknowledgement.
    attemptRef.current = null;
  }, []);

  // Scope loss (group switch or unmount) retires the prepared draft. A
  // dispatched send is not cancelled: the facade still publishes its result.
  useEffect(() => {
    const ref = attemptRef;
    return () => {
      const attempt = ref.current;
      if (attempt !== null) abandonChatDraft(scope, attempt.clientId);
    };
  }, [scope]);

  return { messageIdFor, draftEdited, draftSent };
}
