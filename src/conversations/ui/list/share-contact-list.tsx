import { Check, Send, Users, X } from "lucide-react";
import { Button } from "@/shared/ui/button";

export interface SelectedContact {
  name: string;
  phone: string;
  sent: boolean;
}

interface ShareContactListProps {
  contacts: SelectedContact[];
  onRemove: (phone: string) => void;
  onSend: (phone: string) => void;
}

export function ShareContactList({ contacts, onRemove, onSend }: ShareContactListProps) {
  return (
    <div className="max-h-48 space-y-2 overflow-y-auto">
      {contacts.map((contact) => (
        <div
          key={contact.phone}
          className="flex items-center gap-3 rounded-xl border bg-muted/30 p-3"
        >
          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/10 text-primary-text">
            <Users className="h-4 w-4" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium truncate">
              {contact.name || contact.phone}
            </p>
            {contact.name && (
              <p className="text-xs text-muted-foreground">
                {contact.phone}
              </p>
            )}
          </div>
          {contact.sent ? (
            <span className="flex items-center gap-1 text-xs text-success-text">
              <Check className="h-3.5 w-3.5" />
              Enviado
            </span>
          ) : (
            <div className="flex items-center gap-1">
              <Button
                size="sm"
                variant="ghost"
                className="size-11 p-0 text-muted-foreground hover:text-destructive-text"
                aria-label={`Remover ${contact.name || contact.phone}`}
                onClick={() => onRemove(contact.phone)}
              >
                <X className="h-3.5 w-3.5" />
              </Button>
              <Button
                size="sm"
                className="gap-1"
                onClick={() => onSend(contact.phone)}
              >
                <Send className="h-3 w-3" />
                Enviar
              </Button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
