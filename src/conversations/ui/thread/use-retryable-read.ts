import { useCallback, useState } from "react";
import type { RequestErrorCode } from "@/shared/kernel/request-error";
import type { ResourceReadState } from "@/shared/kernel/read-state";

export function useRetryableRead(read: ResourceReadState) {
  const [retriedCode, setRetriedCode] = useState<RequestErrorCode | null>(null);
  const [seenRead, setSeenRead] = useState(read);
  if (read !== seenRead) {
    setSeenRead(read);
    if (read.status !== "loading") setRetriedCode(null);
  }

  const retrying = read.status === "loading" && retriedCode !== null;
  let errorCode = retrying ? retriedCode : null;
  if (read.status === "error") errorCode = read.code;

  const beginRetry = useCallback(() => {
    if (read.status === "error") setRetriedCode(read.code);
  }, [read]);

  return { errorCode, retrying, beginRetry };
}
