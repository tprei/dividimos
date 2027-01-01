"use client";

import { Plus } from "lucide-react";
import type { DivisionMethod } from "@/ledger/domain/expense-record";
import { AddPersonTile, PersonTile, PersonTileGrid } from "@/people/ui/person-tile";
import { haptics } from "@/shared/device/haptics";
import { formatBRL } from "@/shared/kernel/cents";
import { Button } from "@/shared/ui/button";
import { SegmentedControl } from "@/shared/ui/segmented-control";
import type { ShareGesture } from "./share-slider";
import { SplitShareRow } from "./split-share-row";

export interface SplitPerson {
  id: string;
  /** Already disambiguated display label. */
  label: string;
  /** Full name for accessible labels. */
  name: string;
  avatarUrl: string | null;
  isGuest: boolean;
  joining?: boolean;
  /** Why they cannot be picked. They show faded among the faces, with no row of their own. */
  whyNot?: string;
}

export interface SplitEditorProps {
  /** Names the group of rows for assistive tech, e.g. "Quem consumiu". */
  label: string;
  people: readonly SplitPerson[];
  mode: DivisionMethod;
  onModeChange: (mode: DivisionMethod) => void;
  included: readonly string[];
  onToggle: (id: string) => void;
  basisPointsById: Readonly<Record<string, number>>;
  centsById: Readonly<Record<string, number>>;
  onShareChange: (id: string, value: number, gesture?: ShareGesture) => void;
  /** Per person, what "Completar" would add (basis points or centavos); absent when nothing. */
  completable: Readonly<Record<string, number>>;
  /** Gives the person everything nobody else was given by hand. */
  onComplete: (id: string) => void;
  /** Shown only while someone's share was typed by hand. */
  onSplitEvenly: (() => void) | null;
  /** Text when nobody is included, e.g. "Escolha quem pagou." */
  emptyText: string;
  /** Verb for accessible labels: "consumiu" / "pagou". */
  shareVerb: string;
  /** Total minus what the shares add up to; shown only when nonzero. */
  remainderCents: number;
  /** Fades who takes no part, when everyone starts in. */
  fadesOut?: boolean;
  /** Brings in someone who is not in the bill yet. */
  onAddPerson?: () => void;
  /** Shown only while somebody is out and one tap should bring all in. */
  onIncludeAll?: (() => void) | null;
}

const MODE_OPTIONS = [
  { value: "equal", label: "Igual" },
  { value: "percentage", label: "%" },
  { value: "fixed", label: "Valores" },
] as const;

export function SplitEditor(props: SplitEditorProps) {
  const { label, mode, onModeChange, included, onSplitEvenly, onIncludeAll = null, emptyText, remainderCents } = props;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 split-typing:hidden">
        <SegmentedControl
          aria-label={`Como dividir: ${label}`}
          value={mode}
          options={MODE_OPTIONS}
          onChange={(value) => {
            const next = MODE_OPTIONS.find((option) => option.value === value);
            if (next) onModeChange(next.value);
          }}
          className="flex-1 basis-52 large-text:auto-cols-auto"
        />
        {onSplitEvenly && <SplitShortcut text="Dividir igual" onClick={onSplitEvenly} />}
        {onIncludeAll && <SplitShortcut text="Todos" onClick={onIncludeAll} />}
      </div>
      {mode === "equal" ? <EqualTiles {...props} /> : <ShareRows {...props} mode={mode} />}
      <SplitStatus included={included} emptyText={emptyText} remainderCents={remainderCents} />
    </div>
  );
}

function SplitShortcut({ text, onClick }: { text: string; onClick: () => void }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="ml-auto"
      onClick={() => {
        haptics.selectionChanged();
        onClick();
      }}
    >
      {text}
    </Button>
  );
}

function EqualTiles({ label, people, included, centsById, fadesOut, onToggle, onAddPerson }: SplitEditorProps) {
  const amounts = included.map((id) => formatBRL(centsById[id] ?? 0));
  return (
    <PersonTileGrid label={label} size="sm" words={[...people.map((person) => person.label), ...amounts]}>
      {people.map((person) => {
        const selected = included.includes(person.id);
        return (
          <PersonTile
            key={person.id}
            {...person}
            size="sm"
            fadesOut={fadesOut}
            selected={selected}
            detail={selected ? formatBRL(centsById[person.id] ?? 0) : ""}
            onPress={() => onToggle(person.id)}
          />
        );
      })}
      {onAddPerson && <AddPersonTile label="Outra" actionLabel="Outra pessoa" size="sm" onPress={onAddPerson} />}
    </PersonTileGrid>
  );
}

function ShareRows({
  label,
  people,
  mode,
  included,
  basisPointsById,
  centsById,
  completable,
  shareVerb,
  onToggle,
  onShareChange,
  onComplete,
  onAddPerson,
}: SplitEditorProps & { mode: Exclude<DivisionMethod, "equal"> }) {
  return (
    <ul aria-label={label} className="@container divide-y divide-border">
      {people.map((person) => {
        if (person.whyNot !== undefined) return null;
        const selected = included.includes(person.id);
        return (
          <SplitShareRow
            key={person.id}
            person={person}
            mode={mode}
            selected={selected}
            basisPoints={basisPointsById[person.id] ?? 0}
            cents={centsById[person.id] ?? 0}
            extra={selected ? (completable[person.id] ?? 0) : 0}
            shareVerb={shareVerb}
            onToggle={() => onToggle(person.id)}
            onShareChange={(value, gesture) => onShareChange(person.id, value, gesture)}
            onComplete={() => onComplete(person.id)}
          />
        );
      })}
      {onAddPerson && (
        <li>
          <button
            type="button"
            onClick={() => {
              haptics.selectionChanged();
              onAddPerson();
            }}
            className="flex min-h-12 w-full items-center gap-2.5 rounded-control text-left text-sm font-semibold text-primary-text outline-none hover:bg-muted/40 focus-visible:bg-muted/60"
          >
            <Plus aria-hidden="true" className="size-5 shrink-0" />
            Outra pessoa
          </button>
        </li>
      )}
    </ul>
  );
}

function SplitStatus({
  included,
  emptyText,
  remainderCents,
}: Pick<SplitEditorProps, "included" | "emptyText" | "remainderCents">) {
  if (included.length === 0) {
    return (
      <p role="status" className="px-1 text-xs text-muted-foreground">
        {emptyText}
      </p>
    );
  }
  if (remainderCents === 0) return null;
  return (
    <p role="status" className="px-1 text-xs font-semibold text-destructive-text">
      {remainderCents > 0 ? `Faltam ${formatBRL(remainderCents)}` : `Sobram ${formatBRL(-remainderCents)}`}
    </p>
  );
}
