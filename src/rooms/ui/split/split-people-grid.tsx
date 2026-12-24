import { PersonToggle } from "@/expenses/ui/wizard/person-toggle";
import type { SplitPerson } from "@/rooms/domain/split-draft";
import { Button } from "@/shared/ui/button";

export function SplitPeopleGrid({ people, onToggle, onEveryone, onClear }: {
  people: SplitPerson[];
  onToggle: (participantId: string) => void;
  onEveryone: () => void;
  onClear: () => void;
}) {
  const count = people.filter((person) => person.selected).length;
  let summary = "Quem divide?";
  if (count === 1) summary = "1 pessoa";
  if (count > 1) summary = `${count} pessoas`;

  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">{summary}</span>
        <div className="flex gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onEveryone}
          >
            Todos
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onClear}
          >
            Limpar
          </Button>
        </div>
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(2.75rem,1fr))] gap-x-1 gap-y-3 pt-1">
        {people.map(({ person, label, selected, sweepDegrees }) => (
          <div
            key={person.id}
            className="flex min-w-0 flex-col items-center gap-1"
          >
            <PersonToggle
              id={person.id}
              name={person.displayName}
              label={label}
              avatarUrl={person.avatarUrl}
              isGuest={person.isGuest}
              selected={selected}
              arc={{ startDegrees: 0, sweepDegrees }}
              onToggle={() => onToggle(person.id)}
            />
            <span
              title={person.displayName}
              className="w-full truncate text-center text-xs font-medium"
            >
              {label}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
