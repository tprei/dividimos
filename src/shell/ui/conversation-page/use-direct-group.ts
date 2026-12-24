import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { selectDirectGroup } from "@/groups/application/direct-group";
import { dmErrorMessage, startDirectMessage } from "@/groups/application/start-direct-message";
import { currentSession } from "@/shared/backend/session";
import { useAppStore } from "@/store/app-store";

/** Finds the conversation with this person, asking the server to create it when there is none. */
export function useDirectGroup(counterpartyId: string) {
  const linkedGroupId = useSearchParams().get("groupId");
  const me = useAppStore((state) => state.me);
  const dm = useAppStore((state) => selectDirectGroup(state, counterpartyId, linkedGroupId));
  const [refused, setRefused] = useState<{ pair: string; message: string } | null>(null);
  const [retrying, setRetrying] = useState(false);
  const requestedPairRef = useRef<string | null>(null);
  const pair = me === null ? null : `${me.id}:${counterpartyId}`;

  const request = useCallback(
    (requestedPair: string) => {
      requestedPairRef.current = requestedPair;
      const session = currentSession();
      return startDirectMessage(counterpartyId).then(
        () => setRefused((current) => (current?.pair === requestedPair ? null : current)),
        (error: unknown) => {
          if (!session.isCurrent() || requestedPairRef.current !== requestedPair) return;
          requestedPairRef.current = null;
          setRefused({ pair: requestedPair, message: dmErrorMessage(error) });
        },
      );
    },
    [counterpartyId],
  );

  useEffect(() => {
    if (pair === null || dm) {
      requestedPairRef.current = pair;
      return;
    }
    if (refused?.pair === pair || requestedPairRef.current === pair) return;
    void request(pair);
  }, [dm, pair, refused, request]);

  return {
    me,
    dm,
    errorMessage: !dm && refused?.pair === pair ? refused.message : null,
    retrying,
    retry: () => {
      if (pair === null) return;
      setRetrying(true);
      void request(pair).finally(() => setRetrying(false));
    },
  };
}
