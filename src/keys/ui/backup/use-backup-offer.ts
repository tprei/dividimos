"use client";

import { createElement, useCallback, useEffect, useState } from "react";
import { BackupOfferCard, type BackupOfferState } from "@/keys/ui/backup/backup-offer-card";
import { useClientOnly } from "@/shared/device/use-client-only";
import { supportsPasskeyBackup } from "@/keys/infrastructure/passkey";
import { createPasskeyBackup, listPasskeyBackups } from "@/keys/application/back-up-account";
import { useKeyStore } from "@/keys/application/keys-store";

const DECLINE_SNOOZE_MS = 30 * 24 * 60 * 60 * 1000;
const DECLINE_KEY_PREFIX = "dividimos:backup-offer-declined:";

function declinedRecently(userId: string): boolean {
  try {
    const declinedAt = Number(localStorage.getItem(`${DECLINE_KEY_PREFIX}${userId}`));
    return Number.isFinite(declinedAt) && Date.now() - declinedAt < DECLINE_SNOOZE_MS;
  } catch {
    return false;
  }
}

function recordDecline(userId: string): void {
  try {
    localStorage.setItem(`${DECLINE_KEY_PREFIX}${userId}`, String(Date.now()));
  } catch {
    return;
  }
}

export function useBackupOffer(user: { id: string; handle: string } | null): null | {
  showAfterOrphanWrite: () => void;
  card: React.ReactNode;
} {
  const supported = useClientOnly(supportsPasskeyBackup);
  const storageDenied = useKeyStore((state) => state.durableStorageDenied);
  const [offer, setOffer] = useState<{ userId: string; state: BackupOfferState } | null>(null);
  const userId = user?.id ?? null;
  const handle = user?.handle ?? null;

  const showAfterOrphanWrite = useCallback(() => {
    if (!supported || userId === null || declinedRecently(userId)) return;
    listPasskeyBackups().then(
      (backups) => {
        if (backups.length === 0)
          setOffer((current) => (current?.userId === userId ? current : { userId, state: "idle" }));
      },
      () => undefined,
    );
  }, [supported, userId]);

  const create = useCallback(() => {
    if (userId === null || handle === null) return;
    setOffer({ userId, state: "busy" });
    createPasskeyBackup({ id: userId, handle }).then(
      (result) => {
        const state = result.kind === "ok" ? "done" : result.kind === "cancelled" ? "idle" : "error";
        setOffer({ userId, state });
      },
      () => setOffer({ userId, state: "error" }),
    );
  }, [userId, handle]);

  useEffect(() => {
    if (!storageDenied || !supported || userId === null) return;
    useKeyStore.getState().setDurableStorageDenied(false);
    showAfterOrphanWrite();
  }, [storageDenied, supported, userId, showAfterOrphanWrite]);

  if (!supported || user === null) return null;
  const card =
    offer?.userId === user.id
      ? createElement(BackupOfferCard, {
          state: offer.state,
          onCreate: create,
          onDismiss: () => {
            recordDecline(user.id);
            setOffer({ userId: user.id, state: "idle" });
          },
        })
      : null;
  return { showAfterOrphanWrite, card };
}
