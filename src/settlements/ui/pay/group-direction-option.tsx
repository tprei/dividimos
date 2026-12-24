import { ArrowRight } from "lucide-react";
import { UserAvatar } from "@/people/ui/user-avatar";
import { cn } from "@/shared/ui/cn";
import { handleRadioNav } from "./group-radio-keyboard";
import type { GroupPaymentPerson } from "./group-register-payment-sheet";

export function DirectionOption({
  selected,
  disabled,
  onSelect,
  onRadioNav,
  label,
  from,
  to,
  testId,
}: {
  selected: boolean;
  disabled: boolean;
  onSelect: () => void;
  onRadioNav: (index: number) => void;
  label: string;
  from: GroupPaymentPerson;
  to: GroupPaymentPerson;
  testId: string;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onSelect}
      onKeyDown={(event) => handleRadioNav(event, onRadioNav)}
      tabIndex={selected ? 0 : -1}
      data-testid={testId}
      className={cn(
        "flex min-h-11 items-center justify-center gap-1.5 rounded-lg outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50",
        selected ? "bg-card shadow-sm ring-1 ring-primary/40" : "opacity-60 hover:opacity-90",
      )}
    >
      <UserAvatar id={from.id} name={from.name} avatarUrl={from.avatarUrl} size="sm" />
      <ArrowRight
        aria-hidden="true"
        className={cn("size-4", selected ? "text-primary-text" : "text-muted-foreground")}
        strokeWidth={2.5}
      />
      <UserAvatar id={to.id} name={to.name} avatarUrl={to.avatarUrl} size="sm" />
    </button>
  );
}
