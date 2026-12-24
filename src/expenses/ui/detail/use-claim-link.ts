"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { buildClaimUrl } from "@/groups/domain/claim-link";
import {
  clearClaimToken,
  isCurrentSeal,
  readClaimTokenEntry,
  readyOwnerId,
  writeClaimToken,
} from "@/keys/infrastructure/claim-link-storage";
import { useAppStore } from "@/store/app-store";
import { useKeyStore } from "@/keys/application/keys-store";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { createGuestClaimToken, revokeGuestClaimToken, type IssuedGuestClaim } from "@/groups/application/claim-guest";
import { loadExpense } from "@/expenses/application/load-expenses";
import { currentSession } from "@/shared/backend/session";
import type { GuestParticipant } from "@/ledger/domain/expense-record";

/** The account entitled to this device's claim cache right now, or null after a switch or lock. */
function sessionClaimOwner(): string | null {
  return readyOwnerId({ status: useKeyStore.getState().status, userId: useAppStore.getState().me?.id ?? null });
}

/** A link just issued has no generation until the bill is read again, and is not saved before that. */
type HeldClaimLink = IssuedGuestClaim & { generation: number | null };

function readGeneration(expenseId: string, guestId: string): number {
  const detail = useAppStore.getState().expenseDetails[expenseId];
  return detail?.participants.find((p) => p.guest?.id === guestId)?.guest?.claimLinkGeneration ?? 0;
}

export interface ClaimLink {
  claimUrl: string | null;
  expiresAt: string | null;
  canReplace: boolean;
  working: "issue" | "revoke" | null;
  issue: () => Promise<void>;
  revoke: () => Promise<void>;
}

interface UseClaimLinkOptions {
  open: boolean;
  guest: GuestParticipant;
  groupId: string;
  expenseId: string;
  billVersionNo: number;
}

export function useClaimLink({ open, guest, groupId, expenseId, billVersionNo }: UseClaimLinkOptions): ClaimLink {
  const [entry, setEntry] = useState<HeldClaimLink | null>(null);
  const keyStatus = useKeyStore((s) => s.status);
  const meId = useAppStore((s) => s.me?.id ?? null);
  const ownerId = readyOwnerId({ status: keyStatus, userId: meId });
  const epochs = useKeyStore((s) => s.groupEpochs);
  const [working, setWorking] = useState<"issue" | "revoke" | null>(null);
  const inFlightRef = useRef(false);

  const issue = useCallback(async () => {
    const owner = ownerId;
    const session = currentSession();
    if (inFlightRef.current || owner === null) return;
    inFlightRef.current = true;
    setWorking("issue");
    try {
      const next = await createGuestClaimToken({ guestId: guest.id, groupId });
      if (sessionClaimOwner() !== owner || !session.isCurrent()) return;
      clearClaimToken(guest.id);
      setEntry({ ...next, generation: null });
      await loadExpense(expenseId);
      if (sessionClaimOwner() !== owner || !session.isCurrent()) return;
      const generation = readGeneration(expenseId, guest.id);
      if (generation === 0) return;
      writeClaimToken(guest.id, owner, { ...next, generation });
      setEntry({ ...next, generation });
    } catch (error) {
      if (sessionClaimOwner() === owner && session.isCurrent()) toast.error(requestErrorMessage(error));
    } finally {
      inFlightRef.current = false;
      setWorking(null);
    }
  }, [guest.id, groupId, expenseId, ownerId]);

  const revoke = useCallback(async () => {
    const owner = ownerId;
    const session = currentSession();
    if (inFlightRef.current || owner === null) return;
    inFlightRef.current = true;
    setWorking("revoke");
    try {
      await revokeGuestClaimToken(guest.id);
      if (sessionClaimOwner() !== owner || !session.isCurrent()) return;
      clearClaimToken(guest.id);
      setEntry(null);
      await loadExpense(expenseId);
    } catch (error) {
      if (sessionClaimOwner() === owner && session.isCurrent()) toast.error(requestErrorMessage(error));
    } finally {
      inFlightRef.current = false;
      setWorking(null);
    }
  }, [guest.id, expenseId, ownerId]);

  useEffect(() => {
    if (!open) return;
    if (guest.claimedBy) {
      if (ownerId !== null) clearClaimToken(guest.id);
      setEntry(null);
      return;
    }
    if (ownerId === null) {
      setEntry(null);
      return;
    }
    // Opening only reads the local cache: a popover boundary must never
    // generate or revoke a link on its own. Issuing is an explicit action.
    setEntry(readClaimTokenEntry(guest.id, ownerId));
  }, [open, guest.id, guest.claimedBy, ownerId]);

  const usable = entry !== null && isCurrentSeal(entry.sealedAt, epochs) && entry.versionNo === billVersionNo
    && (entry.generation === null || entry.generation === guest.claimLinkGeneration);
  const credential = usable && entry !== null ? { token: entry.token, linkKey: entry.linkKey } : null;
  const expiresAt = credential !== null && entry !== null ? entry.expiresAt : null;
  const claimUrl = credential ? buildClaimUrl(credential) : null;
  const canReplace = guest.claimedBy === null;

  return { claimUrl, expiresAt, canReplace, working, issue, revoke };
}
