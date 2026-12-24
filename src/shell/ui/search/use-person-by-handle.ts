"use client";

import { useEffect, useState } from "react";
import { findPersonByHandle } from "@/groups/application/find-person";
import type { Person } from "@/people/domain/person";
import { handleToLookUp } from "@/shell/domain/search";

type Lookup = { query: string; person: Person | null; failed: boolean };

/** Looks up an exact handle half a second after the person stops typing it. */
export function usePersonByHandle(query: string) {
  const [lookup, setLookup] = useState<Lookup | null>(null);
  const [attempt, setAttempt] = useState(0);
  const handle = handleToLookUp(query);

  useEffect(() => {
    if (handle === null) return;
    const controller = new AbortController();
    const settle = (person: Person | null, failed: boolean) => {
      if (!controller.signal.aborted) setLookup({ query, person, failed });
    };
    const timer = setTimeout(() => {
      findPersonByHandle(handle).then(
        (person) => settle(person, false),
        () => settle(null, true),
      );
    }, 500);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [query, handle, attempt]);

  const current = handle !== null && lookup?.query === query ? lookup : null;
  return {
    person: current?.person ?? null,
    failed: current?.failed ?? false,
    searching: handle !== null && current === null,
    retry: () => {
      setLookup(null);
      setAttempt((count) => count + 1);
    },
  };
}
