"use client";

import { useCallback, useState } from "react";
import type { Person, Me } from "@/people/domain/person";
import type { Guest } from "@/expenses/domain/expense-draft";
import { useDraftStore } from "@/expenses/application/draft-store";
import { useAppStore } from "@/store/app-store";
import { otherAcceptedMembers } from "@/groups/domain/membership";

export interface ScanDraftContext {
  groupId: string | null;
  participants: Person[];
  guests: Guest[];
}

interface UseScanDraftContextOptions {
  me: Me | null;
  reviewingScan: boolean;
  onSelectGroupDefault: (groupId: string | null) => void;
}

export function useScanDraftContext({
  me,
  reviewingScan,
  onSelectGroupDefault,
}: UseScanDraftContextOptions) {
  const [scanDraftContext, setScanDraftContext] = useState<ScanDraftContext | null>(null);

  const onSelectGroup = useCallback(
    (groupId: string | null) => {
      if (!reviewingScan) {
        onSelectGroupDefault(groupId);
        return;
      }
      setScanDraftContext((prev) => {
        if (!prev) return prev;
        if (!groupId) {
          return {
            ...prev,
            groupId: null,
            participants: me ? [me] : [],
          };
        }
        const snapshot = useAppStore.getState().groups[groupId];
        const members = otherAcceptedMembers(snapshot?.members, me?.id)
          .map((m) => m.user);
        return {
          ...prev,
          groupId,
          participants: me ? [me, ...members] : members,
        };
      });
    },
    [me, reviewingScan, onSelectGroupDefault],
  );

  const onAddParticipant = useCallback(
    (profile: Person) => {
      if (!reviewingScan) {
        useDraftStore.getState().addParticipant(profile);
        return;
      }
      setScanDraftContext((prev) => {
        if (!prev) return prev;
        if (prev.participants.some((p) => p.id === profile.id)) return prev;
        return { ...prev, participants: [...prev.participants, profile] };
      });
    },
    [reviewingScan],
  );

  const onRemoveParticipant = useCallback(
    (id: string) => {
      if (!reviewingScan) {
        useDraftStore.getState().removeParticipant(id);
        return;
      }
      setScanDraftContext((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          participants: prev.participants.filter((p) => p.id !== id),
        };
      });
    },
    [reviewingScan],
  );

  const onAddGuest = useCallback(
    (name: string, phone?: string) => {
      if (!reviewingScan) {
        useDraftStore.getState().addGuest(name, phone);
        return;
      }
      const id = `guest_${crypto.randomUUID()}`;
      setScanDraftContext((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          guests: [...prev.guests, { id, name, phone: phone || "", remoteId: null }],
        };
      });
    },
    [reviewingScan],
  );

  const onRemoveGuest = useCallback(
    (id: string) => {
      if (!reviewingScan) {
        useDraftStore.getState().removeGuest(id);
        return;
      }
      setScanDraftContext((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          guests: prev.guests.filter((g) => g.id !== id),
        };
      });
    },
    [reviewingScan],
  );

  const addGuestContacts = useCallback(
    (contacts: Array<{ name: string; phone: string }>) => {
      if (!reviewingScan) {
        for (const c of contacts) {
          useDraftStore.getState().addGuest(c.name || c.phone, c.phone);
        }
        return;
      }
      setScanDraftContext((prev) => {
        if (!prev) return prev;
        const newGuests: Guest[] = contacts.map((c) => ({
          id: `guest_${crypto.randomUUID()}`,
          name: c.name || c.phone,
          phone: c.phone,
          remoteId: null,
        }));
        return { ...prev, guests: [...prev.guests, ...newGuests] };
      });
    },
    [reviewingScan],
  );

  return {
    scanDraftContext,
    setScanDraftContext,
    onSelectGroup,
    onAddParticipant,
    onRemoveParticipant,
    onAddGuest,
    onRemoveGuest,
    addGuestContacts,
  };
}
