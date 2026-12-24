import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { selectDirectGroup } from "@/groups/application/direct-group";
import { dmErrorMessage, startDirectMessage } from "@/groups/application/start-direct-message";
import { currentSession } from "@/shared/backend/session";
import { RequestError, type RequestErrorCode } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";

const FINAL_REFUSALS: Partial<Record<RequestErrorCode, true>> = { user_not_found: true, member_excluded: true };

interface Refusal {
  message: string;
  /** Asking again gets the same answer. */
  final: boolean;
}

function refusalOf(error: unknown): Refusal {
  return {
    message: dmErrorMessage(error),
    final: error instanceof RequestError && FINAL_REFUSALS[error.code] === true,
  };
}

/** Finds the conversation with this person, asking the server to create it when there is none. */
export function useDirectGroup(counterpartyId: string) {
  const linkedGroupId = useSearchParams().get("groupId");
  const me = useAppStore((state) => state.me);
  const dm = useAppStore((state) => selectDirectGroup(state, counterpartyId, linkedGroupId));
  const [refused, setRefused] = useState<(Refusal & { pair: string }) | null>(null);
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
          setRefused({ pair: requestedPair, ...refusalOf(error) });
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
    refusal: !dm && refused?.pair === pair ? refused : null,
    retrying,
    retry: () => {
      if (pair === null) return;
      setRetrying(true);
      void request(pair).finally(() => setRetrying(false));
    },
  };
}
