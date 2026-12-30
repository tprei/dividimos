"use client";

import { useCallback, useState } from "react";
import { QrScannerView } from "@/expenses/ui/receipt/qr-scanner-view";
import { findPersonByHandle } from "@/groups/application/find-person";
import { parseProfileQrCode } from "@/groups/domain/invite-link";
import type { Me, Person } from "@/people/domain/person";
import { haptics } from "@/shared/device/haptics";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";

export interface PersonScannerProps {
  me: Me;
  selectedIds: readonly string[];
  onFound: (person: Person) => void;
}

/** Reads the QR code on somebody's profile and brings that person into the bill. */
export function PersonScanner({ me, selectedIds, onFound }: PersonScannerProps) {
  const [message, setMessage] = useState<string | null>(null);
  const [looking, setLooking] = useState(false);

  const handleDecode = useCallback(
    (data: string) => {
      const profile = parseProfileQrCode(data);
      if (!profile) {
        setMessage("Esse código não é o perfil de uma pessoa.");
        return;
      }
      setLooking(true);
      setMessage(`Buscando @${profile.handle}…`);
      findPersonByHandle(profile.handle).then(
        (person) => {
          setLooking(false);
          const refusal = refusalFor(person, profile.handle, me.id, selectedIds);
          if (person === null || refusal !== null) {
            setMessage(refusal);
            return;
          }
          haptics.success();
          onFound(person);
        },
        (error: unknown) => {
          setLooking(false);
          setMessage(requestErrorMessage(error));
        },
      );
    },
    [me.id, onFound, selectedIds],
  );

  return (
    <div className="space-y-2">
      <QrScannerView onDecode={handleDecode} paused={looking} />
      <p role="status" className="min-h-5 text-center text-sm text-muted-foreground">
        {message ?? "Aponte pro QR code do perfil da pessoa."}
      </p>
    </div>
  );
}

function refusalFor(
  person: Person | null,
  handle: string,
  meId: string,
  selectedIds: readonly string[],
): string | null {
  if (person === null) return `Ninguém com @${handle}.`;
  if (person.id === meId) return "Esse é o seu QR code.";
  if (selectedIds.includes(person.id)) return `${person.name} já está na conta.`;
  if (useAppStore.getState().blockedUsers.some(({ id }) => id === person.id)) {
    return "Essa pessoa não está disponível para esta conta.";
  }
  return null;
}
