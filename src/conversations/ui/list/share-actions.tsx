import { Copy, ExternalLink, MessageCircle, Users } from "lucide-react";
import { Button } from "@/shared/ui/button";

interface ShareActionsProps {
  canShare: boolean;
  hasContactPicker: boolean;
  picking: boolean;
  hasContacts: boolean;
  onPickContacts: () => void;
  onWhatsAppDirect: () => void;
  onShare: () => void;
  onCopy: () => void;
}

export function ShareActions({
  canShare,
  hasContactPicker,
  picking,
  hasContacts,
  onPickContacts,
  onWhatsAppDirect,
  onShare,
  onCopy,
}: ShareActionsProps) {
  return (
    <div className="grid gap-2">
      {hasContactPicker && (
        <Button
          className="w-full"
          variant="outline"
          onClick={onPickContacts}
          disabled={picking}
        >
          <Users className="h-4 w-4" />
          {hasContacts
            ? "Adicionar mais contatos"
            : "Escolher dos contatos"}
        </Button>
      )}

      <Button
        className="w-full"
        onClick={onWhatsAppDirect}
      >
        <MessageCircle className="h-4 w-4" />
        Enviar pelo WhatsApp
      </Button>

      {canShare && (
        <Button
          className="w-full"
          variant="outline"
          onClick={onShare}
        >
          <ExternalLink className="h-4 w-4" />
          Compartilhar
        </Button>
      )}

      <Button
        variant="outline"
        className="w-full"
        onClick={onCopy}
      >
        <Copy className="h-4 w-4" />
        Copiar mensagem
      </Button>
    </div>
  );
}
