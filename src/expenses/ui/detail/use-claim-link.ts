"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { buildClaimUrl } from "@/groups/domain/claim-link";
import {
  type CachedClaimToken,
  clearClaimToken,
  isCurrentSeal,
  readClaimTokenEntry,
  readyOwnerId,
  writeClaimToken,
} from "@/keys/infrastructure/claim-link-storage";
import { useAppStore } from "@/store/app-store";
import { useKeyStore } from "@/keys/application/keys-store";
import { isUnknownOutcome, requestErrorMessage } from "@/shared/kernel/request-error";
import { createGuestClaimToken, revokeGuestClaimToken } from "@/groups/application/claim-guest";
import { loadExpense } from "@/expenses/application/load-expenses";
import { currentSession } from "@/shared/backend/session";
import type { GuestParticipant } from "@/ledger/domain/expense-record";

/** The account entitled to this device's claim cache right now, or null after a switch or lock. */
function sessionClaimOwner(): string | null {
  return readyOwnerId({ status: useKeyStore.getState().status, userId: useAppStore.getState().me?.id ?? null });
}

/** A link just issued has no generation until the bill is read again, and is not saved before that. */
type HeldClaimLink = Omit<CachedClaimToken, "generation"> & { generation?: number | null };

function readGeneration(expenseId: string, guestId: string): number {
  const detail = useAppStore.getState().expenseDetails[expenseId];
  return detail?.participants.find((p) => p.guest?.id === guestId)?.guest?.claimLinkGeneration ?? 0;
}

/** A link saved without its version and generation is shown only while neither can have moved. */
function matchesBill(entry: HeldClaimLink, billVersionNo: number, generation: number): boolean {
  if (entry.generation === undefined) return generation === 1;
  return entry.versionNo === billVersionNo && (entry.generation === null || entry.generation === generation);
}

export interface ClaimLink {
  claimUrl: string | null;
  expiresAt: string | null;
  claimed: boolean;
  unconfirmed: boolean;
  working: "issue" | "revoke" | null;
  issue: () => Promise<void>;
  revoke: () => Promise<void>;
}

interface UseClaimLinkOptions {
  open: boolean;
  guest: GuestParticipant;
  /** Somebody already entered as this guest, so there is no link to send. */
  claimed: boolean;
  groupId: string;
  expenseId: string;
  billVersionNo: number;
}

export function useClaimLink({
  open,
  guest,
  claimed,
  groupId,
  expenseId,
  billVersionNo,
}: UseClaimLinkOptions): ClaimLink {
  const [entry, setEntry] = useState<HeldClaimLink | null>(null);
  const keyStatus = useKeyStore((s) => s.status);
  const meId = useAppStore((s) => s.me?.id ?? null);
  const ownerId = readyOwnerId({ status: keyStatus, userId: meId });
  const epochs = useKeyStore((s) => s.groupEpochs);
  const [working, setWorking] = useState<"issue" | "revoke" | null>(null);
  const inFlightRef = useRef(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const reloadRef = useRef(0);
  const billVersionRef = useRef(billVersionNo);
  useEffect(() => {
    billVersionRef.current = billVersionNo;
  }, [billVersionNo]);

  const settle = useCallback((next: HeldClaimLink | null) => {
    reloadRef.current += 1;
    setEntry(next);
    setUnconfirmed(false);
  }, []);

  const forget = useCallback(() => {
    clearClaimToken(guest.id);
    settle(null);
  }, [guest.id, settle]);

  /** Reads the bill again, so its version and generation decide whether the saved link shows. */
  const confirm = useCallback(
    (owner: string) => {
      reloadRef.current += 1;
      const reload = reloadRef.current;
      const session = currentSession();
      void loadExpense(expenseId).then(
        () => {
          if (reload !== reloadRef.current || sessionClaimOwner() !== owner || !session.isCurrent()) return;
          const saved = readClaimTokenEntry(guest.id, owner);
          const generation = readGeneration(expenseId, guest.id);
          // A bill that moved past the saved link may hold the one that got no answer.
          if (saved ? !matchesBill(saved, billVersionRef.current, generation) : generation > 0) return;
          const confirmed = saved && { ...saved, unconfirmed: undefined };
          if (confirmed) writeClaimToken(guest.id, owner, confirmed);
          settle(confirmed);
        },
        () => undefined,
      );
    },
    [guest.id, expenseId, settle],
  );

  const doubt = useCallback(
    (owner: string) => {
      const saved = readClaimTokenEntry(guest.id, owner);
      const held = saved && { ...saved, unconfirmed: true };
      if (held) writeClaimToken(guest.id, owner, held);
      setEntry(held);
      setUnconfirmed(true);
      confirm(owner);
    },
    [guest.id, confirm],
  );

  const issue = useCallback(async () => {
    const owner = ownerId;
    const session = currentSession();
    if (inFlightRef.current || owner === null) return;
    inFlightRef.current = true;
    setWorking("issue");
    let sent = false;
    let answered = false;
    try {
      const next = await createGuestClaimToken({
        guestId: guest.id,
        groupId,
        onSend: () => {
          sent = true;
        },
      });
      answered = true;
      if (sessionClaimOwner() !== owner || !session.isCurrent()) return;
      clearClaimToken(guest.id);
      settle({ ...next, generation: null });
      await loadExpense(expenseId);
      if (sessionClaimOwner() !== owner || !session.isCurrent()) return;
      const generation = readGeneration(expenseId, guest.id);
      if (generation === 0) return;
      writeClaimToken(guest.id, owner, { ...next, generation });
      setEntry({ ...next, generation });
    } catch (error) {
      if (sessionClaimOwner() !== owner || !session.isCurrent()) return;
      if (sent && !answered && isUnknownOutcome(error)) doubt(owner);
      toast.error(requestErrorMessage(error));
    } finally {
      inFlightRef.current = false;
      setWorking(null);
    }
  }, [guest.id, groupId, expenseId, ownerId, settle, doubt]);

  const revoke = useCallback(async () => {
    const owner = ownerId;
    const session = currentSession();
    if (inFlightRef.current || owner === null) return;
    inFlightRef.current = true;
    setWorking("revoke");
    let answered = false;
    try {
      await revokeGuestClaimToken(guest.id);
      answered = true;
      if (sessionClaimOwner() !== owner || !session.isCurrent()) return;
      forget();
      await loadExpense(expenseId);
    } catch (error) {
      if (sessionClaimOwner() !== owner || !session.isCurrent()) return;
      if (!answered && isUnknownOutcome(error)) doubt(owner);
      toast.error(requestErrorMessage(error));
    } finally {
      inFlightRef.current = false;
      setWorking(null);
    }
  }, [guest.id, expenseId, ownerId, forget, doubt]);

  useEffect(() => {
    if (!open) return;
    if (claimed) {
      if (ownerId !== null) clearClaimToken(guest.id);
      settle(null);
      return;
    }
    if (ownerId === null) {
      settle(null);
      return;
    }
    // Opening only reads the local cache: a popover boundary must never
    // generate or revoke a link on its own. Issuing is an explicit action.
    const saved = readClaimTokenEntry(guest.id, ownerId);
    setEntry(saved);
    setUnconfirmed(saved?.unconfirmed === true);
    if (saved?.unconfirmed) confirm(ownerId);
  }, [open, guest.id, claimed, ownerId, settle, confirm]);

  const usable =
    !unconfirmed &&
    entry !== null &&
    isCurrentSeal(entry.sealedAt, epochs) &&
    matchesBill(entry, billVersionNo, guest.claimLinkGeneration);
  const credential = usable && entry !== null ? { token: entry.token, linkKey: entry.linkKey } : null;
  const expiresAt = credential !== null && entry !== null ? entry.expiresAt : null;
  const claimUrl = credential ? buildClaimUrl(credential) : null;

  return { claimUrl, expiresAt, claimed, unconfirmed, working, issue, revoke };
}
