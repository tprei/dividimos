"use client";

import { useState } from "react";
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
  setShareGuest: (share: IssuedGuestShare | null) => void;
  shareGeneration: number;
  issuingGuestId: string | null;
  handleShareGuest: (guest: { id: string; displayName: string; expenseId: string }) => Promise<void>;
}

interface UseGuestShareArgs {
  snapshot: GroupSnapshot;
}

export function useGuestShare({ snapshot }: UseGuestShareArgs): GuestShareState {
  const [shareGuest, setShareGuest] = useState<IssuedGuestShare | null>(null);
  const [shareGeneration, setShareGeneration] = useState(0);
  const [issuingGuestId, setIssuingGuestId] = useState<string | null>(null);

  const handleShareGuest = async (guest: {
    id: string;
    displayName: string;
    expenseId: string;
  }) => {
    const owner = useAppStore.getState().me?.id ?? null;
    const session = currentSession();
    if (owner === null) return;
    setIssuingGuestId(guest.id);
    haptics.tap();
    try {
      const issued = await createGuestClaimToken({ guestId: guest.id, groupId: snapshot.group.id });
      if (useAppStore.getState().me?.id !== owner || !session.isCurrent()) return;
      const expense = snapshot.recentExpenses.find((e) => e.id === guest.expenseId);
      setShareGuest({
        guestId: guest.id,
        guestName: guest.displayName,
        credential: { token: issued.token, linkKey: issued.linkKey },
        sealedAt: issued.sealedAt,
        ownerId: owner,
        expenseTitle: expense?.title ?? snapshot.group.name,
      });
      setShareGeneration((g) => g + 1);
    } catch (error) {
      if (useAppStore.getState().me?.id === owner && session.isCurrent()) {
        haptics.error();
        toast.error(requestErrorMessage(error));
      }
    } finally {
      setIssuingGuestId(null);
    }
  };

  return { shareGuest, setShareGuest, shareGeneration, issuingGuestId, handleShareGuest };
}
