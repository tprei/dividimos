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
import { isUnknownOutcome, RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import { createGuestClaimToken, renewGuestClaimToken, revokeGuestClaimToken } from "@/groups/application/claim-guest";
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

/** A link saved without its generation is shown only while no other can have replaced it. */
function isLatestLink(entry: HeldClaimLink, generation: number): boolean {
  if (entry.generation === undefined) return generation === 1;
  return entry.generation === null || entry.generation === generation;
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
  /** One of the guest's bills, read again to learn the generation of their link. */
  expenseId: string;
}

/** The link this device keeps for the guest, and how it stays true to the one on the server. */
function useSavedLink({ guest, groupId, expenseId }: Pick<UseClaimLinkOptions, "guest" | "groupId" | "expenseId">) {
  const [entry, setEntry] = useState<HeldClaimLink | null>(null);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const reloadRef = useRef(0);

  const settle = useCallback((next: HeldClaimLink | null) => {
    reloadRef.current += 1;
    setEntry(next);
    setUnconfirmed(false);
  }, []);

  const forget = useCallback(() => {
    clearClaimToken(guest.id);
    settle(null);
  }, [guest.id, settle]);

  /** Reads the bill again, so the generation of the guest's link decides whether the saved one shows. */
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
          // A generation past the saved link may be the one that got no answer.
          if (saved ? !isLatestLink(saved, generation) : generation > 0) return;
          const confirmed = saved && { ...saved, unconfirmed: undefined };
          if (confirmed) writeClaimToken(guest.id, owner, confirmed);
          settle(confirmed);
        },
        () => undefined,
      );
    },
    [guest.id, expenseId, settle],
  );

  /** Brings the saved link up to date while it shows, and drops it once the server says it does not work any more. */
  const renew = useCallback(
    (owner: string, saved: CachedClaimToken) => {
      reloadRef.current += 1;
      const reload = reloadRef.current;
      const session = currentSession();
      const isStillShown = () => reload === reloadRef.current && sessionClaimOwner() === owner && session.isCurrent();
      void renewGuestClaimToken({ guestId: guest.id, groupId, link: saved }).then(
        (expiresAt) => {
          if (!isStillShown()) return;
          const renewed = { ...saved, expiresAt };
          writeClaimToken(guest.id, owner, renewed);
          settle(renewed);
        },
        (error: unknown) => {
          if (isStillShown() && error instanceof RequestError && error.code === "invalid_token") forget();
        },
      );
    },
    [guest.id, groupId, settle, forget],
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

  /** Opening only reads the local cache. It never makes or turns off a link, which are explicit actions. */
  const show = useCallback(
    (owner: string) => {
      const saved = readClaimTokenEntry(guest.id, owner);
      setEntry(saved);
      setUnconfirmed(saved?.unconfirmed === true);
      if (saved?.unconfirmed) confirm(owner);
      else if (saved) renew(owner, saved);
    },
    [guest.id, confirm, renew],
  );

  return { entry, setEntry, unconfirmed, settle, forget, doubt, show };
}

export function useClaimLink({ open, guest, claimed, groupId, expenseId }: UseClaimLinkOptions): ClaimLink {
  const keyStatus = useKeyStore((s) => s.status);
  const meId = useAppStore((s) => s.me?.id ?? null);
  const ownerId = readyOwnerId({ status: keyStatus, userId: meId });
  const epochs = useKeyStore((s) => s.groupEpochs);
  const { entry, setEntry, unconfirmed, settle, forget, doubt, show } = useSavedLink({ guest, groupId, expenseId });
  const [working, setWorking] = useState<"issue" | "revoke" | null>(null);
  const inFlightRef = useRef(false);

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
  }, [guest.id, groupId, expenseId, ownerId, setEntry, settle, doubt]);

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
    if (claimed && ownerId !== null) clearClaimToken(guest.id);
    if (claimed || ownerId === null) settle(null);
    else show(ownerId);
  }, [open, guest.id, claimed, ownerId, settle, show]);

  const usable =
    !unconfirmed &&
    entry !== null &&
    isCurrentSeal(entry.sealedAt, epochs) &&
    isLatestLink(entry, guest.claimLinkGeneration);
  const credential = usable && entry !== null ? { token: entry.token, linkKey: entry.linkKey } : null;
  const expiresAt = credential !== null && entry !== null ? entry.expiresAt : null;
  const claimUrl = credential ? buildClaimUrl(credential) : null;

  return { claimUrl, expiresAt, claimed, unconfirmed, working, issue, revoke };
}
