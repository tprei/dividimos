"use client";

import { useEffect, useState } from "react";
import { openCopiedCents } from "@/settlements/infrastructure/copied-amount";
import type { CopiedPix } from "@/settlements/domain/copied-pix";

export function useCopiedCents(ownerId: string | undefined, copy: CopiedPix | undefined): number | undefined {
  const [opened, setOpened] = useState<{ sealedCents: string; cents: number | undefined } | null>(null);

  useEffect(() => {
    if (!ownerId || !copy || copy.cents !== undefined || copy.sealedCents === undefined) return;
    const { sealedCents } = copy;
    let current = true;
    void openCopiedCents(ownerId, { ...copy, sealedCents }).then((cents) => {
      if (current) setOpened({ sealedCents, cents });
    });
    return () => {
      current = false;
    };
  }, [ownerId, copy]);

  if (!copy) return undefined;
  return copy.cents ?? (opened?.sealedCents === copy.sealedCents ? opened?.cents : undefined);
}
