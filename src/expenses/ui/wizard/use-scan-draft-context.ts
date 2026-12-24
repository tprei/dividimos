"use client";

import { useCallback, useState } from "react";
import type { Person } from "@/people/domain/person";
import type { Guest } from "@/expenses/domain/expense-draft";

/** Who divides the receipt under review. It only reaches the draft when the receipt is accepted. */
export interface ScanDraftContext {
  groupId: string | null;
  participants: Person[];
  guests: Guest[];
}

export function useScanDraftContext() {
  const [scanDraftContext, setScanDraftContext] = useState<ScanDraftContext | null>(null);

  const edit = useCallback((change: (context: ScanDraftContext) => ScanDraftContext) => {
    setScanDraftContext((context) => context && change(context));
  }, []);

  const addParticipant = useCallback(
    (profile: Person) =>
      edit((context) =>
        context.participants.some((person) => person.id === profile.id)
          ? context
          : { ...context, participants: [...context.participants, profile] },
      ),
    [edit],
  );

  const removeParticipant = useCallback(
    (id: string) =>
      edit((context) => ({
        ...context,
        participants: context.participants.filter((person) => person.id !== id),
      })),
    [edit],
  );

  const addGuests = useCallback(
    (added: ReadonlyArray<{ name: string; phone?: string }>) =>
      edit((context) => ({
        ...context,
        guests: [
          ...context.guests,
          ...added.map(({ name, phone }) => ({
            id: `guest_${crypto.randomUUID()}`,
            name,
            phone: phone ?? "",
            remoteId: null,
          })),
        ],
      })),
    [edit],
  );

  const removeGuest = useCallback(
    (id: string) =>
      edit((context) => ({ ...context, guests: context.guests.filter((guest) => guest.id !== id) })),
    [edit],
  );

  return { scanDraftContext, setScanDraftContext, addParticipant, removeParticipant, addGuests, removeGuest };
}
