"use client";

import { ArrowLeft, Contact, QrCode, X } from "lucide-react";
import dynamic from "next/dynamic";
import { useState } from "react";
import { PeoplePicker, type GroupGuestOption } from "@/expenses/ui/wizard/people-picker";
import type { Me, Person } from "@/people/domain/person";
import { haptics } from "@/shared/device/haptics";
import { Button } from "@/shared/ui/button";
import { Skeleton } from "@/shared/ui/skeleton";

const PersonScanner = dynamic(() => import("./person-scanner").then((m) => ({ default: m.PersonScanner })), {
  ssr: false,
  loading: () => (
    <div role="status" aria-label="Abrindo a câmera">
      <Skeleton className="aspect-square w-full rounded-2xl" />
    </div>
  ),
});

export interface FindPersonProps {
  me: Me;
  /** Everyone already in the bill, who shows as "Na conta". */
  selectedIds: readonly string[];
  /** Offers known people before anything is typed, for when they are not on the screen behind. */
  showSuggestions: boolean;
  hasContactPicker: boolean;
  /** People with no account who are already in the bill's group. */
  groupGuests: readonly GroupGuestOption[];
  onPickContacts: () => Promise<void>;
  onAddPerson: (person: Person) => void;
  onAddGuest: (name: string) => void;
  onAddGroupGuest: (id: string) => void;
}

/** Finds someone known, adds a guest by name or looks up an exact @, with contacts and QR one tap away. */
export function FindPerson({
  me,
  selectedIds,
  showSuggestions,
  hasContactPicker,
  groupGuests,
  onPickContacts,
  onAddPerson,
  onAddGuest,
  onAddGroupGuest,
}: FindPersonProps) {
  const [scanning, setScanning] = useState(false);
  const [picking, setPicking] = useState(false);

  if (scanning) {
    return (
      <div className="space-y-3">
        <PersonScanner me={me} selectedIds={selectedIds} onFound={onAddPerson} />
        <Button type="button" variant="secondary" className="w-full" onClick={() => setScanning(false)}>
          <X aria-hidden="true" />
          Fechar câmera
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <PeoplePicker
        me={me}
        selectedIds={selectedIds}
        showSuggestions={showSuggestions}
        autoFocus
        groupGuests={groupGuests}
        onAddPerson={onAddPerson}
        onAddGuest={onAddGuest}
        onAddGroupGuest={onAddGroupGuest}
      />
      <div className="flex flex-wrap gap-2">
        {hasContactPicker && (
          <Button
            type="button"
            variant="secondary"
            className="flex-1"
            pending={picking}
            onClick={async () => {
              haptics.selectionChanged();
              setPicking(true);
              await onPickContacts();
              setPicking(false);
            }}
          >
            <Contact aria-hidden="true" />
            Contatos
          </Button>
        )}
        <Button
          type="button"
          variant="secondary"
          className="flex-1"
          onClick={() => {
            haptics.selectionChanged();
            setScanning(true);
          }}
        >
          <QrCode aria-hidden="true" />
          Ler QR code
        </Button>
      </div>
    </div>
  );
}

export function OtherPerson({ onBack, ...find }: FindPersonProps & { onBack: () => void }) {
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-1">
        <Button type="button" variant="ghost" size="icon" aria-label="Voltar" className="-ml-2" onClick={onBack}>
          <ArrowLeft className="size-5" />
        </Button>
        <h2 tabIndex={-1} data-question className="text-xl leading-7 font-bold outline-none">
          Outra pessoa
        </h2>
      </div>
      <FindPerson {...find} />
    </div>
  );
}
