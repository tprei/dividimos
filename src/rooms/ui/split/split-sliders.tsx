import { DivisionSlider } from "@/expenses/ui/division/division-slider";
import { GuestAvatar } from "@/people/ui/guest-avatar";
import { UserAvatar } from "@/people/ui/user-avatar";
import type { SplitPerson } from "@/rooms/domain/split-draft";
import type { SplitHelper } from "@/rooms/ui/split/use-item-split";
import { Button } from "@/shared/ui/button";
import { Money } from "@/shared/ui/money";

const FRACTION_HELPERS = [
  { denominator: 2, label: "½" },
  { denominator: 3, label: "⅓" },
  { denominator: 4, label: "¼" },
] as const;

type SplitHelpersProps = {
  multiUnit: boolean;
  activeName: string | null;
  onHelper: (helper: SplitHelper) => void;
};

function SplitHelpers({ multiUnit, activeName, onHelper }: SplitHelpersProps) {
  return (
    <div className="flex flex-wrap items-center gap-1">
      <span
        className="mr-1 max-w-24 truncate text-xs text-muted-foreground"
        title={activeName ?? undefined}
      >
        {activeName}
      </span>
      {multiUnit && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="rounded-full"
          aria-label={`+1 para ${activeName}`}
          onClick={() => onHelper("unit")}
        >
          +1
        </Button>
      )}
      {!multiUnit && FRACTION_HELPERS.map(({ denominator, label }) => (
        <Button
          key={denominator}
          type="button"
          variant="outline"
          size="sm"
          className="min-w-11 rounded-full"
          aria-label={`${label} para ${activeName}`}
          onClick={() => onHelper(denominator)}
        >
          {label}
        </Button>
      ))}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="rounded-full"
        aria-label={`Resto para ${activeName}`}
        onClick={() => onHelper("rest")}
      >
        Resto
      </Button>
    </div>
  );
}

export function SplitSliders({ people, multiUnit, maximum, activeName, onFocus, onChange, onEqualize, onHelper }: {
  people: SplitPerson[];
  multiUnit: boolean;
  maximum: number;
  activeName: string | null;
  onFocus: (participantId: string) => void;
  onChange: (participantId: string, value: number) => void;
  onEqualize: () => void;
  onHelper: (helper: SplitHelper) => void;
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between">
        <span className="text-xs text-muted-foreground">
          {multiUnit ? "Por unidade" : "Por proporção"}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onEqualize}
        >
          Igualar
        </Button>
      </div>
      {people.map(({ person, label, quantity, amount, sliderValue }) => (
        <div
          key={person.id}
          data-person-id={person.id}
          onFocus={() => onFocus(person.id)}
          onPointerDown={() => onFocus(person.id)}
          className="rounded-lg px-1 pt-1"
        >
          <div className="flex items-center gap-2 text-sm">
            {person.isGuest ? (
              <GuestAvatar
                id={person.id}
                name={person.displayName}
                size="xs"
              />
            ) : (
              <UserAvatar
                id={person.id}
                name={person.displayName}
                avatarUrl={person.avatarUrl}
                size="xs"
              />
            )}
            <span
              title={person.displayName}
              className="min-w-0 flex-1 truncate font-medium"
            >
              {label}
            </span>
            <span className="text-xs text-muted-foreground tabular-nums">{quantity}</span>
            {amount !== undefined && (
              <Money
                cents={amount}
                className="text-xs font-semibold tabular-nums"
              />
            )}
          </div>
          <DivisionSlider
            ariaLabel={`Parte de ${label}`}
            ariaValuetext={quantity}
            min={0}
            max={maximum}
            value={sliderValue}
            snap={multiUnit ? { step: 1, threshold: 0 } : { step: 5, threshold: 2 }}
            onChange={(value) => onChange(person.id, value)}
          />
        </div>
      ))}
      <SplitHelpers multiUnit={multiUnit} activeName={activeName} onHelper={onHelper} />
    </div>
  );
}
