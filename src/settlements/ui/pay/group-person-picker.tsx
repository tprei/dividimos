import { Check } from "lucide-react";
import { UserAvatar } from "@/people/ui/user-avatar";
import { cn } from "@/shared/ui/cn";
import { handleRadioNav } from "./group-radio-keyboard";
import type { GroupPaymentCounterparty } from "./group-register-payment-sheet";

interface GroupPersonPickerProps {
  counterparties: GroupPaymentCounterparty[];
  selectedId: string | undefined;
  labels: Map<string, string>;
  shortLabels: Map<string, string>;
  focusIndex: number;
  disabled: boolean;
  onPick: (member: GroupPaymentCounterparty) => void;
}

export function GroupPersonPicker({
  counterparties,
  selectedId,
  labels,
  shortLabels,
  focusIndex,
  disabled,
  onPick,
}: GroupPersonPickerProps) {
  return (
    <section aria-labelledby="group-payment-who">
      <h3 id="group-payment-who" className="mb-2 text-xs font-medium text-muted-foreground">
        Com quem?
      </h3>
      <div
        role="radiogroup"
        aria-labelledby="group-payment-who"
        className="-mx-4 flex snap-x gap-1 overflow-x-auto px-3 pt-1 pb-1 [scrollbar-width:none]"
      >
        {counterparties.map((member, index) => {
          const selected = member.id === selectedId;
          return (
            <button
              key={member.id}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={labels.get(member.id) ?? member.name}
              tabIndex={index === focusIndex ? 0 : -1}
              disabled={disabled}
              onClick={() => onPick(member)}
              onKeyDown={(event) =>
                handleRadioNav(event, (nextIndex) => {
                  const next = counterparties[nextIndex];
                  if (next) onPick(next);
                })
              }
              className="flex w-17 shrink-0 snap-start flex-col items-center gap-1.5 rounded-xl px-1 py-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <span
                className={cn(
                  "relative rounded-full ring-offset-2 ring-offset-card transition-shadow",
                  selected ? "ring-2 ring-primary" : "ring-0",
                )}
              >
                <UserAvatar id={member.id} name={member.name} avatarUrl={member.avatarUrl} size="md" />
                {selected && (
                  <span
                    aria-hidden="true"
                    className="absolute -right-1 -bottom-1 flex size-5 items-center justify-center rounded-full border-2 border-card bg-primary text-primary-foreground"
                  >
                    <Check className="size-3" strokeWidth={3} />
                  </span>
                )}
              </span>
              <span
                className={cn(
                  "w-full truncate text-center text-xs",
                  selected ? "font-semibold text-foreground" : "text-muted-foreground",
                )}
              >
                {shortLabels.get(member.id) ?? member.name}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
