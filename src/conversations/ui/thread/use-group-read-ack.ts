"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { markRead } from "@/conversations/application/mark-read";
import type { ConversationState } from "@/conversations/domain/conversation-state";
import type { GroupSnapshot, MemberStatus } from "@/groups/domain/group";
import type { Me } from "@/people/domain/person";

interface GroupReadAckOptions {
  groupId: string;
  me: Me | null;
  myStatus: MemberStatus | undefined;
  snapshot: GroupSnapshot | null;
  historyStatus: ConversationState["reconcile"]["status"] | undefined;
  readableThroughId: string | null;
}

export function useGroupReadAck({
  groupId,
  me,
  myStatus,
  snapshot,
  historyStatus,
  readableThroughId,
}: GroupReadAckOptions) {
  const renderedBoundaryKey = `${me?.id ?? ""}:${groupId}`;
  const [renderedBoundary, setRenderedBoundary] = useState<{
    key: string;
    id: string | null;
  }>({ key: renderedBoundaryKey, id: null });
  const renderedThroughId =
    renderedBoundary.key === renderedBoundaryKey ? renderedBoundary.id : null;
  const lastAcknowledgedRef = useRef<string | null>(null);
  const handleRenderedThrough = useCallback(
    (messageId: string | null) => {
      setRenderedBoundary({ key: renderedBoundaryKey, id: messageId });
    },
    [renderedBoundaryKey],
  );
  useEffect(() => {
    if (!snapshot || !me || myStatus !== "accepted" || snapshot.unreadCount === 0) return;
    if (historyStatus !== "ready" || !readableThroughId || renderedThroughId !== readableThroughId) return;
    if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
    if (lastAcknowledgedRef.current === readableThroughId) return;
    lastAcknowledgedRef.current = readableThroughId;
    markRead(groupId, readableThroughId).catch(() => {
      lastAcknowledgedRef.current = null;
    });
  }, [
    groupId,
    historyStatus,
    me,
    myStatus,
    readableThroughId,
    renderedThroughId,
    snapshot,
  ]);
  return handleRenderedThrough;
}
