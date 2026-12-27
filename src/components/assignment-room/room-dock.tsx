"use client";

import { Check } from "lucide-react";
import { useState } from "react";
import { TableMark } from "@/components/assignment-room/room-faces";
import { RoomParticipantAvatar } from "@/components/assignment-room/room-participant-avatar";
import { Money } from "@/components/shared/money";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverDescription, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { haptics } from "@/hooks/use-haptics";
import type { RoomParticipantMoney } from "@/lib/assignment-room-projection";
import { cn } from "@/lib/utils";
import type { AssignmentRoomParticipant } from "@/types/assignment-room";

export const EVERYONE = "everyone";

interface RoomDockProps {
  participants: readonly AssignmentRoomParticipant[];
  labels: ReadonlyMap<string, string>;
  money: Record<string, RoomParticipantMoney> | null;
  selfParticipantId: string;
  target: string;
  disabled: boolean;
  removable: boolean;
  onTarget: (target: string) => void;
  onRemove: (participantId: string) => void;
}

const placeClass = "flex min-h-11 w-16 shrink-0 grow flex-col items-center gap-1 rounded-2xl py-1.5 outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

function Seat({ name, label, done, selected, cents, children }: {
  name: string;
  label: string;
  done: boolean;
  selected: boolean;
  cents: number | null;
  children: React.ReactNode;
}) {
  return (
    <>
      <span className="relative flex">
        <span className={cn("flex rounded-full transition-[box-shadow,opacity]", selected ? "ring-3 ring-primary ring-offset-2 ring-offset-background" : "opacity-60")}>{children}</span>
        {done && (
          <span className="absolute -right-0.5 -bottom-0.5 flex size-4.5 items-center justify-center rounded-full bg-success text-success-foreground ring-2 ring-background">
            <Check aria-hidden="true" className="size-3" strokeWidth={3.5} />
          </span>
        )}
      </span>
      <span title={name} className={cn("max-w-full truncate text-xs", selected ? "font-bold" : "text-muted-foreground")}>{label}</span>
      <span className="h-4 text-xs leading-4 text-muted-foreground tabular-nums">{cents !== null && <Money cents={cents} />}</span>
    </>
  );
}

/** Whoever is picked here is who the next tap on the list marks. Tapping the picked person again opens their options. */
export function RoomDock({ participants, labels, money, selfParticipantId, target, disabled, removable, onTarget, onRemove }: RoomDockProps) {
  const [menuFor, setMenuFor] = useState<string | null>(null);

  function pick(id: string) {
    haptics.selectionChanged();
    onTarget(id);
  }

  return (
    <section aria-label="Na sala" className="border-t bg-background/95 px-3 pt-2 backdrop-blur">
      <div className="mx-auto flex max-w-lg overflow-x-auto md:max-w-2xl">
        {participants.map((person) => {
          const label = person.id === selfParticipantId ? "Você" : labels.get(person.id) ?? person.displayName;
          const own = money?.[person.id];
          const selected = target === person.id;
          const seat = (
            <Seat name={person.displayName} label={label} done={person.id !== selfParticipantId && person.done} selected={selected} cents={own?.withFeeCents ?? null}>
              <RoomParticipantAvatar id={person.id} person={person} size="md" />
            </Seat>
          );
          if (!selected || person.id === selfParticipantId || !removable) {
            return (
              <button key={person.id} type="button" aria-pressed={selected} aria-label={person.displayName} className={placeClass} onClick={() => pick(person.id)}>
                {seat}
              </button>
            );
          }
          return (
            <Popover key={person.id} open={menuFor === person.id} onOpenChange={(open) => setMenuFor(open ? person.id : null)}>
              <PopoverTrigger aria-pressed={selected} aria-label={person.displayName} className={placeClass}>
                {seat}
              </PopoverTrigger>
              <PopoverContent side="top">
                <PopoverTitle>{person.displayName}</PopoverTitle>
                {own && <PopoverDescription>{own.lineCount === 1 ? "1 item" : `${own.lineCount} itens`}, <Money cents={own.itemsCents} /></PopoverDescription>}
                <Button variant="ghost" className="w-full bg-destructive/10 text-destructive-text hover:bg-destructive/15" disabled={disabled} onClick={() => { onRemove(person.id); setMenuFor(null); onTarget(selfParticipantId); }}>
                  Remover da sala
                </Button>
              </PopoverContent>
            </Popover>
          );
        })}
        <button type="button" aria-pressed={target === EVERYONE} aria-label="Todos" className={placeClass} onClick={() => pick(EVERYONE)}>
          <Seat name="Todos" label="Todos" done={false} selected={target === EVERYONE} cents={null}><TableMark size="md" /></Seat>
        </button>
      </div>
    </section>
  );
}
