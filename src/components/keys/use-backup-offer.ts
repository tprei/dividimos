"use client";

import { createElement, useCallback, useEffect, useState } from "react";
import { BackupOfferCard, type BackupOfferState } from "@/components/keys/backup-offer-card";
import { useClientOnly } from "@/hooks/use-client-only";
import { supportsPasskeyBackup } from "@/lib/e2ee/passkey-prf";
import { createPasskeyBackup, listPasskeyBackups } from "@/lib/sync/account-backups";
import { useKeyStore } from "@/stores/key-store";

export function useBackupOffer(user: { id: string; handle: string } | null): null | {
  showAfterOrphanWrite: () => void; card: React.ReactNode;
} {
  const supported = useClientOnly(supportsPasskeyBackup);
  const storageDenied = useKeyStore((state) => state.durableStorageDenied);
  const [offer, setOffer] = useState<{ userId: string; state: BackupOfferState } | null>(null);
  const userId = user?.id ?? null;
  const handle = user?.handle ?? null;

  const showAfterOrphanWrite = useCallback(() => {
    if (!supported || userId === null) return;
    listPasskeyBackups().then((backups) => {
      if (backups.length === 0) setOffer((current) => (current?.userId === userId ? current : { userId, state: "idle" }));
    }, () => undefined);
  }, [supported, userId]);

  const create = useCallback(() => {
    if (userId === null || handle === null) return;
    setOffer({ userId, state: "busy" });
    createPasskeyBackup({ id: userId, handle }).then((result) => {
      const state = result.kind === "ok" ? "done" : result.kind === "cancelled" ? "idle" : "error";
      setOffer({ userId, state });
    }, () => setOffer({ userId, state: "error" }));
  }, [userId, handle]);

  useEffect(() => {
    if (!storageDenied || !supported || userId === null) return;
    useKeyStore.getState().setDurableStorageDenied(false);
    showAfterOrphanWrite();
  }, [storageDenied, supported, userId, showAfterOrphanWrite]);

  if (!supported || user === null) return null;
  const card = offer?.userId === user.id
    ? createElement(BackupOfferCard, {
        state: offer.state,
        onCreate: create,
        onDismiss: () => setOffer({ userId: user.id, state: "idle" }),
      })
    : null;
  return { showAfterOrphanWrite, card };
}
