import { Banknote } from "lucide-react";
import { IconButton } from "@/shared/ui/icon-button";

interface GroupPaymentButtonProps {
  disabled: boolean;
  onOpen: () => void;
}

export function GroupPaymentButton({ disabled, onOpen }: GroupPaymentButtonProps) {
  return (
    <IconButton
      aria-label="Registrar pagamento"
      title="Registrar pagamento"
      aria-haspopup="dialog"
      className="rounded-full text-success-text hover:text-success-text"
      disabled={disabled}
      onClick={onOpen}
    >
      <Banknote className="size-5" />
    </IconButton>
  );
}
