"use client";

import { useState } from "react";
import toast from "react-hot-toast";
import { Users2 } from "lucide-react";
import { PeoplePicker } from "@/expenses/ui/wizard/people-picker";
import { ParticipantsGroupPicker } from "./participants-group-picker";
import { ParticipantsList } from "./participants-list";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import type { Person, Me } from "@/people/domain/person";
import type { GroupSnapshot } from "@/groups/domain/group";

export interface ParticipantsStepProps {
  me: Me;
  participants: Person[];
  guests: { id: string; name: string }[];
  selectedGroupId: string | null;
  groups: GroupSnapshot[];
  createGroup: { enabled: boolean; name: string };
  onToggleCreateGroup: (enabled: boolean) => void;
  onCreateGroupName: (name: string) => void;
  onSelectGroup: (groupId: string | null) => void;
  onAddParticipant: (user: Person) => void;
  onRemoveParticipant: (id: string) => void;
  onAddGuest: (name: string, phone?: string) => void;
  onRemoveGuest: (id: string) => void;
  hasContactPicker: boolean;
  onPickContacts: () => Promise<void>;
  showGroupPicker?: boolean;
}

export function ParticipantsStep({
  me,
  participants,
  guests,
  selectedGroupId,
  groups,
  createGroup,
  onToggleCreateGroup,
  onCreateGroupName,
  onSelectGroup,
  onAddParticipant,
  onRemoveParticipant,
  onAddGuest,
  onRemoveGuest,
  onPickContacts,
  hasContactPicker,
  showGroupPicker = true,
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

  const selectedGroup = groups.find((g) => g.group.id === selectedGroupId) ?? null;
  const memberRows = selectedGroup
    ? selectedGroup.members.filter((m) => m.userId !== me.id)
    : [];
  const addedRows = participants.filter(
    (p) => p.id !== me.id && !memberRows.some((m) => m.userId === p.id),
  );
  const othersCount = participants.filter((p) => p.id !== me.id).length;
  const isSingleUserNoGuests = othersCount === 1 && guests.length === 0;

  return (
    <div className="space-y-3">
      <ParticipantsGroupPicker
        showGroupPicker={showGroupPicker}
        groups={groups}
        selectedGroup={selectedGroup}
        onSelectGroup={onSelectGroup}
      />
      <ParticipantsList
        me={me}
        participants={participants}
        guests={guests}
        selectedGroup={selectedGroup}
        memberRows={memberRows}
        addedRows={addedRows}
        showGroupPicker={showGroupPicker}
        onAddParticipant={onAddParticipant}
        onRemoveParticipant={onRemoveParticipant}
        onRemoveGuest={onRemoveGuest}
      />

      <PeoplePicker
        me={me}
        selectedIds={participants.map((p) => p.id)}
        showSuggestions={!selectedGroup}
        onAddPerson={onAddParticipant}
        onAddGuest={(name) => onAddGuest(name)}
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

      {showGroupPicker && !selectedGroupId && !isSingleUserNoGuests && (
        <div className="rounded-panel border border-border bg-card px-3 py-2.5">
          <label className="flex min-h-11 items-center gap-2.5">
            <input
              type="checkbox"
              checked={createGroup.enabled}
              onChange={(e) => onToggleCreateGroup(e.target.checked)}
              className="size-4 accent-primary"
            />
            <span className="text-sm font-medium">Criar grupo com essas pessoas</span>
          </label>
          {createGroup.enabled && (
            <Input
              type="text"
              placeholder="Nome do grupo"
              value={createGroup.name}
              onChange={(e) => onCreateGroupName(e.target.value)}
              className="mt-2"
            />
          )}
        </div>
      )}
    </div>
  );
}
