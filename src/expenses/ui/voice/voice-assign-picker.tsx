"use client";

import { Search, UserPlus } from "lucide-react";
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { VoiceCandidate } from "@/expenses/application/voice-people";
import { GuestAvatar } from "@/people/ui/guest-avatar";
import { NewPersonCircle } from "@/people/ui/person-tile";
import { UserAvatar } from "@/people/ui/user-avatar";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/shared/ui/popover";
import { haptics } from "@/shared/device/haptics";
import { foldForSearch, matchPeople } from "@/people/domain/person-search";
import { cn } from "@/shared/ui/cn";
import type { Person } from "@/people/domain/person";

export interface VoiceAssignPickerProps {
  spokenName: string;
  people: readonly VoiceCandidate[];
  suggestedCount: number;
  inGroup: boolean;
  me: Person;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPickPerson: (person: VoiceCandidate) => void;
  onPickMe: () => void;
  onAddGuest: () => void;
}

const LONG_LIST = 8;
const MAX_SUGGESTIONS = 3;

const optionClass =
  "h-auto w-full justify-start gap-3 whitespace-normal px-2 text-left focus-visible:ring-inset motion-safe:active:scale-100";

function spanOf(text: string, query: string): [number, number] | null {
  if (query === "") return null;
  let folded = "";
  const origins: number[] = [];
  let offset = 0;
  for (const char of text) {
    const piece = /\s/.test(char) ? " " : foldForSearch(char);
    for (let index = 0; index < piece.length; index += 1) origins.push(offset);
    folded += piece;
    offset += char.length;
  }
  const start = folded.indexOf(query);
  if (start === -1) return null;
  const end = start + query.length;
  return [origins[start], end < origins.length ? origins[end] : text.length];
}

function Marked({ text, span }: { text: string; span: [number, number] | null }) {
  if (span === null) return text;
  return (
    <>
      {text.slice(0, span[0])}
      <mark className="rounded-tight bg-primary/30 text-inherit">{text.slice(span[0], span[1])}</mark>
      {text.slice(span[1])}
    </>
  );
}

function OptionText({
  title,
  subtitle,
  prominent = false,
}: {
  title: ReactNode;
  subtitle: ReactNode;
  prominent?: boolean;
}) {
  return (
    <span className="min-w-0 flex-1">
      <span className={cn("block truncate font-semibold", prominent ? "text-base leading-6" : "text-sm leading-5")}>
        {title}
      </span>
      <span className="block truncate text-xs font-normal leading-4 text-muted-foreground">{subtitle}</span>
    </span>
  );
}

function PersonOption({
  person,
  query,
  prominent,
  onPick,
}: {
  person: VoiceCandidate;
  query: string;
  prominent: boolean;
  onPick: (person: VoiceCandidate) => void;
}) {
  const isGuest = person.guestLabel !== undefined;
  const name = person.guestLabel ?? person.name;
  const size = prominent ? "md" : "sm";
  const nameSpan = spanOf(name, query);
  const handleSpan = nameSpan === null ? spanOf(person.handle, query) : null;
  return (
    <Button
      type="button"
      variant="ghost"
      onClick={() => onPick(person)}
      className={cn(
        optionClass,
        prominent ? "min-h-14 py-2 hover:bg-primary/15 dark:hover:bg-primary/15" : "min-h-12 py-1.5",
      )}
    >
      {isGuest ? (
        <GuestAvatar id={person.id} name={person.name} size={size} />
      ) : (
        <UserAvatar id={person.id} name={person.name} avatarUrl={person.avatarUrl} size={size} />
      )}
      <OptionText
        prominent={prominent}
        title={
          <span title={name}>
            <Marked text={name} span={nameSpan} />
          </span>
        }
        subtitle={
          isGuest ? (
            "Convidado existente"
          ) : (
            <span title={`@${person.handle}`}>
              @<Marked text={person.handle} span={handleSpan} />
            </span>
          )
        }
      />
    </Button>
  );
}

function PeopleSection({
  label,
  people,
  query,
  prominent,
  onPick,
}: {
  label: string;
  people: readonly VoiceCandidate[];
  query: string;
  prominent: boolean;
  onPick: (person: VoiceCandidate) => void;
}) {
  const labelId = useId();
  return (
    <section className="space-y-1">
      <p id={labelId} className="px-1 text-xs font-semibold text-muted-foreground">
        {label}
      </p>
      <ul aria-labelledby={labelId} className={cn(prominent && "rounded-lg bg-primary/10 p-1")}>
        {people.map((person) => (
          <li key={person.id}>
            <PersonOption person={person} query={query} prominent={prominent} onPick={onPick} />
          </li>
        ))}
      </ul>
    </section>
  );
}

export function VoiceAssignPicker({
  spokenName,
  people,
  suggestedCount,
  inGroup,
  me,
  open,
  onOpenChange,
  onPickPerson,
  onPickMe,
  onAddGuest,
}: VoiceAssignPickerProps) {
  const [filter, setFilter] = useState("");
  const filterRef = useRef<HTMLInputElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const listId = useId();
  const long = people.length > LONG_LIST;
  const trimmedFilter = long ? filter.trim() : "";
  const query = foldForSearch(spokenName).replace(/\s+/g, " ").replace(/^@/, "").trim();
  const hits = trimmedFilter === "" ? null : new Set(matchPeople(people, trimmedFilter));
  const visible = hits === null ? people : people.filter((person) => hits.has(person));
  const suggestedIds = new Set(people.slice(0, Math.min(suggestedCount, MAX_SUGGESTIONS)).map((person) => person.id));
  const suggested = visible.filter((person) => suggestedIds.has(person.id));
  const others = visible.filter((person) => !suggestedIds.has(person.id));
  const othersLabel = inGroup
    ? suggested.length > 0
      ? "Outras pessoas"
      : "Pessoas do grupo"
    : suggested.length > 0
      ? "Outras pessoas"
      : "Pessoas";

  const changeOpen = (next: boolean) => {
    if (!next) setFilter("");
    onOpenChange(next);
  };

  const pickPerson = (person: VoiceCandidate) => {
    haptics.selectionChanged();
    setFilter("");
    onPickPerson(person);
  };

  const pickMe = () => {
    haptics.selectionChanged();
    setFilter("");
    onPickMe();
  };

  const addGuest = () => {
    haptics.tap();
    setFilter("");
    onAddGuest();
  };

  const pickFirstMatch = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (trimmedFilter !== "" && visible.length > 0) pickPerson(visible[0]);
  };

  const title = `Quem é ${spokenName}?`;
  const trigger = (
    <Button type="button" size="sm" variant="outline" className="ml-auto" aria-label={`Atribuir ${spokenName}`} />
  );

  const options = (
    <>
      <div id={listId} className={cn("space-y-4", long && "min-h-0 flex-1 overflow-y-auto overscroll-contain")}>
        {people.length === 0 && (
          <p className="px-1 text-sm text-muted-foreground">
            {inGroup ? "Ainda não tem mais ninguém no grupo." : "Você ainda não dividiu contas com ninguém."}
          </p>
        )}
        {suggested.length > 0 && (
          <PeopleSection
            label={suggested.length === 1 ? "Parece ser" : "Pode ser"}
            people={suggested}
            query={query}
            prominent
            onPick={pickPerson}
          />
        )}
        {others.length > 0 && (
          <PeopleSection label={othersLabel} people={others} query={query} prominent={false} onPick={pickPerson} />
        )}
        {long && (
          <div role="status">
            {visible.length === 0 && (
              <p className="break-words px-1 py-2 text-sm text-muted-foreground">
                Ninguém encontrado para “{trimmedFilter}”.
              </p>
            )}
          </div>
        )}
      </div>
      <div className="-mx-1 space-y-0.5 border-t border-border px-1 pt-2">
        <Button type="button" variant="ghost" onClick={pickMe} className={cn(optionClass, "min-h-12 py-1.5")}>
          <UserAvatar id={me.id} name={me.name} avatarUrl={me.avatarUrl} size="sm" />
          <OptionText title="Sou eu" subtitle={`@${me.handle}`} />
        </Button>
        <Button
          type="button"
          variant="ghost"
          aria-label={`Adicionar ${spokenName} como convidado`}
          onClick={addGuest}
          className={cn(optionClass, "min-h-12 py-1.5")}
        >
          <NewPersonCircle size="sm" icon={<UserPlus />} />
          <OptionText
            title={<span title={spokenName}>Adicionar &ldquo;{spokenName}&rdquo;</span>}
            subtitle="Novo convidado"
          />
        </Button>
      </div>
    </>
  );

  if (long) {
    return (
      <Dialog open={open} onOpenChange={changeOpen}>
        <DialogTrigger render={trigger}>Atribuir</DialogTrigger>
        <DialogContent
          initialFocus={(openType) => (openType === "touch" ? titleRef.current : filterRef.current)}
          className="h-[36rem] overflow-hidden"
        >
          <DialogHeader>
            <DialogTitle ref={titleRef} tabIndex={-1} className="break-words outline-none">
              {title}
            </DialogTitle>
          </DialogHeader>
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              ref={filterRef}
              type="text"
              aria-label={inGroup ? "Buscar pessoa do grupo" : "Buscar pessoa"}
              aria-controls={listId}
              placeholder="Nome ou @handle"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="done"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              onKeyDown={pickFirstMatch}
              className="pl-9"
            />
          </div>
          {options}
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Popover open={open} onOpenChange={changeOpen}>
      <PopoverTrigger render={trigger}>Atribuir</PopoverTrigger>
      <PopoverContent align="end">
        <PopoverTitle className="break-words px-1">{title}</PopoverTitle>
        {options}
      </PopoverContent>
    </Popover>
  );
}
