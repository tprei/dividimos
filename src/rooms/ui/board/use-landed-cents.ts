import { useEffect, useEffectEvent, useState } from "react";

export function useLandedCents(cents: number, whenLanded: () => Promise<unknown>): number {
  const [landed, setLanded] = useState(cents);
  const wait = useEffectEvent(whenLanded);
  useEffect(() => {
    void wait().then(() => setLanded(cents));
  }, [cents]);
  return landed;
}
