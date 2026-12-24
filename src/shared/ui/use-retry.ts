import { useState } from "react";

/** Keeps the message of a failed read on screen while its retry runs. */
export function useRetry(load: () => Promise<unknown>) {
  const [retrying, setRetrying] = useState(false);
  const [retryFailure, setRetryFailure] = useState<string | null>(null);

  const retry = (failure: string | null) => {
    setRetrying(true);
    setRetryFailure(failure);
    void load().finally(() => {
      setRetrying(false);
      setRetryFailure(null);
    });
  };

  return { retrying, retryFailure, retry };
}
