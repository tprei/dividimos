import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { selectDirectGroup } from "@/groups/application/direct-group";
import { dmErrorMessage, startDirectMessage } from "@/groups/application/start-direct-message";
import { memberOf } from "@/groups/domain/membership";
import { currentSession } from "@/shared/backend/session";
import { RequestError, type RequestErrorCode } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";

const FINAL_REFUSALS: Partial<Record<RequestErrorCode, true>> = { user_not_found: true, member_excluded: true };

type Refusal =
  /** Asking again gets the same answer. */
  | { final: true; message?: string }
  | { final: false; message: string };

function refusalOf(error: unknown): Refusal {
  return {
    message: dmErrorMessage(error),
    final: error instanceof RequestError && FINAL_REFUSALS[error.code] === true,
  };
}

const DECLINED = refusalOf(new RequestError("member_excluded"));
const GONE: Refusal = { final: true };

/** Finds the conversation with this person, asking the server to create it when there is none. */
export function useDirectGroup(counterpartyId: string) {
  const linkedGroupId = useSearchParams().get("groupId");
  const me = useAppStore((state) => state.me);
  const dm = useAppStore((state) => selectDirectGroup(state, counterpartyId, linkedGroupId));
  const [refused, setRefused] = useState<(Refusal & { pair: string }) | null>(null);
  const [retrying, setRetrying] = useState(false);
  const requestedPairRef = useRef<string | null>(null);
  const pair = me === null ? null : `${me.id}:${counterpartyId}`;
  const ifGone = memberOf(dm?.members, counterpartyId)?.status === "invited" ? DECLINED : GONE;
  const [shown, setShown] = useState<{ pair: string; ifGone: Refusal } | null>(null);
  if (dm && pair !== null && (shown?.pair !== pair || shown.ifGone !== ifGone)) setShown({ pair, ifGone });

  let refusal: Refusal | null = null;
  if (!dm && pair !== null) {
    if (shown?.pair === pair) refusal = shown.ifGone;
    else if (refused?.pair === pair) refusal = refused;
  }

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
    refusal,
    retrying,
    retry: () => {
      if (pair === null) return;
      setRetrying(true);
      void request(pair).finally(() => setRetrying(false));
    },
  };
}
