import { UserAvatar } from "@/people/ui/user-avatar";
import { DialogTitle } from "@/shared/ui/dialog";
import type { PaymentMode } from "@/settlements/domain/payment-pair";

interface PixPayeeHeaderProps {
  mode: PaymentMode;
  counterpartyId: string;
  recipientName: string;
  counterpartyAvatarUrl?: string | null;
}

export function PixPayeeHeader({ mode, counterpartyId, recipientName, counterpartyAvatarUrl }: PixPayeeHeaderProps) {
  return (
    <div className="flex items-center gap-3 pr-12">
      <UserAvatar id={counterpartyId} name={recipientName} avatarUrl={counterpartyAvatarUrl} size="md" />
      <DialogTitle className="min-w-0 truncate text-lg" title={recipientName}>
        {mode === "collect" ? "Cobrar" : "Pagar"} {recipientName}
      </DialogTitle>
    </div>
  );
}
