"use client";

import { useRef, useState } from "react";
import toast from "react-hot-toast";
import { createGuestClaimToken } from "@/groups/application/claim-guest";
import type { ClaimCredential } from "@/groups/domain/claim-link";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { ClaimLinkSeal } from "@/keys/infrastructure/claim-link-storage";
import { haptics } from "@/shared/device/haptics";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { currentSession } from "@/shared/backend/session";
import { useAppStore } from "@/store/app-store";

export interface IssuedGuestShare {
  guestId: string;
  guestName: string;
  credential: ClaimCredential;
  sealedAt: ClaimLinkSeal;
  ownerId: string;
  expenseTitle: string;
}

export interface GuestShareState {
  shareGuest: IssuedGuestShare | null;
  closeShare: () => void;
  issuingGuestId: string | null;
  handleShareGuest: (guest: { id: string; displayName: string; expenseId: string }) => Promise<void>;
}

interface UseGuestShareArgs {
  snapshot: GroupSnapshot;
}

export function useGuestShare({ snapshot }: UseGuestShareArgs): GuestShareState {
  const [shareGuest, setShareGuest] = useState<IssuedGuestShare | null>(null);
  const [issuingGuestId, setIssuingGuestId] = useState<string | null>(null);
  // Only the latest request may open the dialog, so a slow earlier one never swaps the guest under a finger.
  const latestRef = useRef(0);
  const pendingGuestRef = useRef<string | null>(null);

  const closeShare = () => {
    latestRef.current += 1;
    pendingGuestRef.current = null;
    setIssuingGuestId(null);
    setShareGuest(null);
  };

  const handleShareGuest = async (guest: {
    id: string;
    displayName: string;
    expenseId: string;
  }) => {
    const owner = useAppStore.getState().me?.id ?? null;
    const session = currentSession();
    if (owner === null || pendingGuestRef.current === guest.id) return;
    pendingGuestRef.current = guest.id;
    latestRef.current += 1;
    const request = latestRef.current;
    setIssuingGuestId(guest.id);
    haptics.tap();
    try {
      const issued = await createGuestClaimToken({ guestId: guest.id, groupId: snapshot.group.id });
      if (request !== latestRef.current || useAppStore.getState().me?.id !== owner || !session.isCurrent()) return;
      const expense = snapshot.recentExpenses.find((e) => e.id === guest.expenseId);
      setShareGuest({
        guestId: guest.id,
        guestName: guest.displayName,
        credential: { token: issued.token, linkKey: issued.linkKey },
        sealedAt: issued.sealedAt,
        ownerId: owner,
        expenseTitle: expense?.title ?? snapshot.group.name,
      });
    } catch (error) {
      if (request === latestRef.current && useAppStore.getState().me?.id === owner && session.isCurrent()) {
        haptics.error();
        toast.error(requestErrorMessage(error));
      }
    } finally {
      if (request === latestRef.current) {
        pendingGuestRef.current = null;
        setIssuingGuestId(null);
      }
    }
  };

  return { shareGuest, closeShare, issuingGuestId, handleShareGuest };
}
