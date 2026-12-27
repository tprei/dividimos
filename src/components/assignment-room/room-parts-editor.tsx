"use client";

import { Check, Minus, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { RoomParticipantAvatar } from "@/components/assignment-room/room-participant-avatar";
import { DivisionSlider } from "@/components/bill/division-slider";
import { Money } from "@/components/shared/money";
import { Button } from "@/components/ui/button";
import { haptics } from "@/hooks/use-haptics";
import { ROOM_TICKS_PER_MILLIUNIT } from "@/lib/assignment-room-money";
import { isEvenSplit, partsOf, percentToTicks, shareToPercent, splitTicksEvenly, ticksForParts } from "@/lib/assignment-room-split";
import type { AssignmentItemShare, AssignmentRoomItem, AssignmentRoomParticipant } from "@/types/assignment-room";

const MAX_PARTS = 9;
const SAVE_DELAY_MS = 500;

interface RoomPartsEditorProps {
  item: AssignmentRoomItem;
  people: readonly AssignmentRoomParticipant[];
  shares: readonly AssignmentItemShare[];
  labels: ReadonlyMap<string, string>;
  selfParticipantId: string;
  previewCents: (shares: readonly AssignmentItemShare[]) => ReadonlyMap<string, number> | null;
  disabled: boolean;
  onSave: (shares: AssignmentItemShare[]) => Promise<boolean>;
}

/**
 * Different parts of one item. Two people share a slider; three or more count
 * parts, so changing one person never moves another's number. Every change
 * saves itself.
 */
export function RoomPartsEditor({ item, people, shares, labels, selfParticipantId, previewCents, disabled, onSave }: RoomPartsEditorProps) {
  const capacity = item.quantityMilliunits * ROOM_TICKS_PER_MILLIUNIT;
  const ids = people.map(({ id }) => id);
  const saved = ids.map((id) => ({ participantId: id, ticks: shares.find((share) => share.participantId === id)?.ticks ?? 0 }));
  const [draft, setDraft] = useState<AssignmentItemShare[] | null>(null);
  const [status, setStatus] = useState<"idle" | "saved" | "failed">("idle");
  const timer = useRef<number | null>(null);
  const flush = useRef<(() => void) | null>(null);
  const current = draft ?? saved;
  const amounts = previewCents(current);
  const even = isEvenSplit(capacity, current);
  const parts = current.every((share) => share.ticks > 0) ? partsOf(current) : current.map(() => 1);
  const name = (id: string) => (id === selfParticipantId ? "Você" : labels.get(id) ?? "");

  async function save(next: AssignmentItemShare[]) {
    flush.current = null;
    const ok = await onSave(next);
    setStatus(ok ? "saved" : "failed");
    setDraft(null);
  }

  function change(next: AssignmentItemShare[], delayMs: number) {
    setDraft(next);
    setStatus("idle");
    if (timer.current !== null) window.clearTimeout(timer.current);
    flush.current = () => void save(next);
    timer.current = window.setTimeout(() => flush.current?.(), delayMs);
  }

  useEffect(() => () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    flush.current?.();
  }, []);

  const face = (person: AssignmentRoomParticipant) => (
    <span className="flex min-w-0 items-center gap-2">
      <RoomParticipantAvatar id={person.id} person={person} size="sm" />
      <span className="min-w-0 leading-tight">
        <span className="block truncate text-xs text-muted-foreground">{name(person.id)}</span>
        {amounts && <Money cents={amounts.get(person.id) ?? 0} size="sm" className="font-bold" />}
      </span>
    </span>
  );

  return (
    <div role="group" aria-label={`Partes de ${item.description}`} className="relative z-10 space-y-1 px-3.5 pb-1">
      {people.length === 2 ? (
        <>
          <div className="flex items-center justify-between gap-3">{face(people[0])}{face(people[1])}</div>
          <DivisionSlider
            ariaLabel={`Parte de ${name(people[0].id)}`}
            ariaValuetext={`${shareToPercent(capacity, current[0].ticks)}%`}
            min={0}
            max={100}
            snap={{ step: 5, threshold: 3 }}
            value={shareToPercent(capacity, current[0].ticks)}
            onChange={(value) => {
              const first = percentToTicks(capacity, Math.min(95, Math.max(5, value)));
              change([{ participantId: ids[0], ticks: first }, { participantId: ids[1], ticks: capacity - first }], SAVE_DELAY_MS);
            }}
          />
        </>
      ) : people.map((person, index) => {
        const step = (by: 1 | -1, Icon: typeof Plus, label: string) => (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="rounded-full"
            aria-label={`${label} de ${name(person.id)}`}
            disabled={disabled || parts[index] + by < 1 || parts[index] + by > MAX_PARTS}
            onClick={() => {
              haptics.selectionChanged();
              change(ticksForParts(capacity, ids, parts.map((count, at) => (at === index ? count + by : count))), SAVE_DELAY_MS);
            }}
          >
            <Icon aria-hidden="true" className="size-4" strokeWidth={2.5} />
          </Button>
        );
        return (
          <div key={person.id} className="flex items-center justify-between gap-2">
            {face(person)}
            <span className="flex shrink-0 items-center">
              {step(-1, Minus, "Menos uma parte")}
              <span className="w-16 text-center text-sm font-semibold tabular-nums">{parts[index] === 1 ? "1 parte" : `${parts[index]} partes`}</span>
              {step(1, Plus, "Mais uma parte")}
            </span>
          </div>
        );
      })}
      <div className="flex min-h-11 items-center justify-between gap-2">
        <span role="status" className="flex items-center gap-1.5 text-sm text-muted-foreground">
          {status === "saved" && <><Check aria-hidden="true" className="size-4 text-success-text" />Salvo</>}
          {status === "failed" && <span className="text-destructive-text">Não deu pra salvar.</span>}
        </span>
        {!even && (
          <Button type="button" variant="ghost" disabled={disabled} onClick={() => { haptics.selectionChanged(); change(splitTicksEvenly(capacity, ids), 0); }}>
            Dividir igual
          </Button>
        )}
      </div>
    </div>
  );
}
