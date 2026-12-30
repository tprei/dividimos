"use client";

import { Check, Send, Users, X } from "lucide-react";
import type { InviteContacts } from "@/groups/ui/invite/use-invite-contacts";
import { isContactPickerSupported } from "@/people/infrastructure/phone-contacts";
import { UserAvatar } from "@/people/ui/user-avatar";
import { haptics } from "@/shared/device/haptics";
import { useClientOnly } from "@/shared/device/use-client-only";
import { Button } from "@/shared/ui/button";

interface GroupInviteContactsProps {
  invites: InviteContacts;
  disabled?: boolean;
  sendLabel: "Enviar" | "Compartilhar";
  onSendAll?: () => void;
}

export function GroupInviteContacts({ invites, disabled = false, sendLabel, onSendAll }: GroupInviteContactsProps) {
  const hasContactPicker = useClientOnly(isContactPickerSupported);
  const { contacts, picking, pick, sendTo, remove } = invites;
  const unsentCount = contacts.filter((contact) => !contact.sent).length;

  if (!hasContactPicker) return null;

  return (
    <div className="flex flex-col gap-2">
      {contacts.length > 0 && (
        <div className="max-h-48 space-y-2 overflow-y-auto">
          {contacts.map((contact) => (
            <div key={contact.phone} className="flex items-center gap-3 rounded-xl border bg-muted/30 p-3">
              <UserAvatar id={contact.phone} name={contact.name || contact.phone} size="sm" />
              <div className="min-w-0 flex-1">
                <p title={contact.name || contact.phone} className="truncate text-sm font-semibold">
                  {contact.name || contact.phone}
                </p>
                {contact.name && <p className="text-xs text-muted-foreground">{contact.phone}</p>}
              </div>
              {contact.sent ? (
                <span className="flex items-center gap-1 text-xs text-success-text">
                  <Check className="size-3.5" aria-hidden="true" />
                  Aberto
                </span>
              ) : (
                <div className="flex items-center gap-1">
                  <Button
                    size="icon"
                    variant="ghost"
                    className="text-muted-foreground hover:text-destructive-text"
                    aria-label={`Remover ${contact.name || contact.phone}`}
                    onClick={() => {
                      haptics.tap();
                      remove(contact.phone);
                    }}
                  >
                    <X className="size-3.5" aria-hidden="true" />
                  </Button>
                  <Button
                    size="sm"
                    variant="whatsapp"
                    disabled={disabled}
                    onClick={() => {
                      haptics.tap();
                      sendTo(contact.phone);
                    }}
                  >
                    <Send className="size-3" aria-hidden="true" />
                    {sendLabel}
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {onSendAll && unsentCount > 1 && (
        <Button variant="whatsapp" className="w-full" disabled={disabled} onClick={onSendAll}>
          <Send aria-hidden="true" />
          Enviar para todos ({unsentCount})
        </Button>
      )}

      <Button
        variant="outline"
        className="w-full"
        disabled={disabled}
        pending={picking}
        pendingLabel="Abrindo contatos…"
        onClick={() => void pick()}
      >
        <Users aria-hidden="true" />
        {contacts.length > 0 ? "Adicionar mais contatos" : "Escolher dos contatos"}
      </Button>
      <p className="text-center text-xs text-muted-foreground">Seus contatos ficam no seu dispositivo.</p>
    </div>
  );
}
