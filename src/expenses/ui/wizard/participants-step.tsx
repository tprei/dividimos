"use client";

import { useState } from "react";
import toast from "react-hot-toast";
import { Users2 } from "lucide-react";
import { PeoplePicker } from "@/expenses/ui/wizard/people-picker";
import { ParticipantsList } from "./participants-list";
import { Button } from "@/shared/ui/button";
import type { Person, Me } from "@/people/domain/person";
import type { GroupSnapshot } from "@/groups/domain/group";

export interface ParticipantsStepProps {
  me: Me;
  participants: Person[];
  guests: { id: string; name: string }[];
  /** Its members stay listed even while they are out. */
  group: GroupSnapshot | null;
  onAddParticipant: (user: Person) => void;
  onRemoveParticipant: (id: string) => void;
  onAddGuest: (name: string) => void;
  onRemoveGuest: (id: string) => void;
  hasContactPicker: boolean;
  onPickContacts: () => Promise<unknown>;
}

export function ParticipantsStep({
  me,
  participants,
  guests,
  group,
  onAddParticipant,
  onRemoveParticipant,
  onAddGuest,
  onRemoveGuest,
  onPickContacts,
  hasContactPicker,
}: ParticipantsStepProps) {
  const [pickingContacts, setPickingContacts] = useState(false);

  const handlePickContacts = async () => {
    setPickingContacts(true);
    try {
      await onPickContacts();
    } catch (err) {
      console.error("Contact picker failed:", err);
      toast.error("Não foi possível abrir os contatos. Tente novamente.");
    } finally {
      setPickingContacts(false);
    }
  };

  const memberRows = group?.members.filter((m) => m.userId !== me.id) ?? [];
  const addedRows = participants.filter(
    (p) => p.id !== me.id && !memberRows.some((m) => m.userId === p.id),
  );

  return (
    <div className="space-y-3">
      <ParticipantsList
        me={me}
        participants={participants}
        guests={guests}
        inGroup={group !== null}
        memberRows={memberRows}
        addedRows={addedRows}
        onAddParticipant={onAddParticipant}
        onRemoveParticipant={onRemoveParticipant}
        onRemoveGuest={onRemoveGuest}
      />

      <PeoplePicker
        me={me}
        selectedIds={participants.map((p) => p.id)}
        showSuggestions={group === null}
        onAddPerson={onAddParticipant}
        onAddGuest={onAddGuest}
      />

      {hasContactPicker && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-11"
          onClick={handlePickContacts}
          pending={pickingContacts}
        >
          <Users2 className="size-4" aria-hidden="true" />
          Dos contatos do celular
        </Button>
      )}
    </div>
  );
}
