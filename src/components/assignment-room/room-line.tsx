"use client";

import { Minus, SlidersHorizontal } from "lucide-react";
import { useState, type ReactNode } from "react";
import { EmptyPlace, RoomFaces } from "@/components/assignment-room/room-faces";
import { RoomPartsEditor } from "@/components/assignment-room/room-parts-editor";
import { RoomParticipantAvatar } from "@/components/assignment-room/room-participant-avatar";
import { ItemIcon } from "@/components/shared/item-icon";
import { Money } from "@/components/shared/money";
import { Button } from "@/components/ui/button";
import { haptics } from "@/hooks/use-haptics";
import { ROOM_TICKS_PER_MILLIUNIT } from "@/lib/assignment-room-money";
import type { RoomMoneyProjection } from "@/lib/assignment-room-projection";
import { formatRoomTicks, TICKS_PER_UNIT } from "@/lib/assignment-room-quantity";
import { splitTicksEvenly } from "@/lib/assignment-room-split";
import { cn } from "@/lib/utils";
import type { AssignmentItemShare, AssignmentRoomClaim, AssignmentRoomItem, AssignmentRoomParticipant } from "@/types/assignment-room";

export interface RoomLineProps {
  /** One item, or the neighbouring units of the same thing. */
  items: readonly AssignmentRoomItem[];
  claims: readonly AssignmentRoomClaim[];
  money: RoomMoneyProjection | null;
  participants: readonly AssignmentRoomParticipant[];
  labels: ReadonlyMap<string, string>;
  selfParticipantId: string;
  /** Who the next tap marks. More than one for "Todos". */
  targets: readonly string[];
  everyone: boolean;
  showIcon: boolean;
  disabled: boolean;
  /** Only the host can give people different parts. */
  host: boolean;
  expanded: boolean;
  error: string | null;
  previewCents: (itemId: string, shares: readonly AssignmentItemShare[]) => ReadonlyMap<string, number> | null;
  onToggleParts: () => void;
  /** The complete set of shares the item should have. */
  onShares: (item: AssignmentRoomItem, shares: AssignmentItemShare[]) => Promise<boolean>;
}

const capacityOf = (item: AssignmentRoomItem) => item.quantityMilliunits * ROOM_TICKS_PER_MILLIUNIT;
const nameList = new Intl.ListFormat("pt-BR", { style: "long", type: "conjunction" });

export function RoomLine(props: RoomLineProps) {
  const { items, claims, money, participants, targets, everyone, selfParticipantId, disabled } = props;
  const [announce, setAnnounce] = useState("");
  const [first] = items;
  const counted = first.splitMode === "per_unit";
  const single = items.length === 1;
  const activeIds = new Set(participants.map(({ id }) => id));
  const sharesOf = (item: AssignmentRoomItem) => claims.filter((claim) => claim.itemId === item.id && activeIds.has(claim.participantId));
  const idsOf = (item: AssignmentRoomItem) => sharesOf(item).map(({ participantId }) => participantId);
  const peopleOf = (item: AssignmentRoomItem) => participants.filter(({ id }) => idsOf(item).includes(id));
  const holdsAll = (item: AssignmentRoomItem) => targets.every((id) => idsOf(item).includes(id));
  const marked = everyone ? items.every(holdsAll) : items.some(holdsAll);
  const ringed = everyone && !marked ? [] : targets;
  const nameOf = (id: string) => (id === selfParticipantId ? "você" : props.labels.get(id) ?? "");
  const whose = everyone ? " para todos" : targets[0] === selfParticipantId ? "" : ` para ${nameOf(targets[0])}`;

  function write(item: AssignmentRoomItem, shares: AssignmentItemShare[]) {
    void props.onShares(item, shares);
  }

  /** Puts the targets on a whole item, or takes them off; everyone on it splits it evenly. */
  function toggle(item: AssignmentRoomItem) {
    const leaving = holdsAll(item);
    const others = idsOf(item).filter((id) => !targets.includes(id));
    const next = participants.map(({ id }) => id).filter((id) => others.includes(id) || (!leaving && targets.includes(id)));
    setAnnounce(next.length === 0 ? "Sem dono" : `${first.description}: ${nameList.format(next.map(nameOf))}`);
    write(item, splitTicksEvenly(capacityOf(item), next));
  }

  /** Adds or takes back counted units for the targets. */
  function count(units: 1 | -1) {
    const current = sharesOf(first).map(({ participantId, ticks }) => ({ participantId, ticks }));
    const free = capacityOf(first) - current.reduce((sum, share) => sum + share.ticks, 0);
    if (everyone) {
      if (holdsAll(first) && (units < 0 || free === 0)) { write(first, []); return; }
      const extra = splitTicksEvenly(free, targets);
      write(first, participants.map(({ id }) => ({
        participantId: id,
        ticks: (current.find((share) => share.participantId === id)?.ticks ?? 0) + (extra.find((share) => share.participantId === id)?.ticks ?? 0),
      })).filter((share) => share.ticks > 0));
      return;
    }
    const [id] = targets;
    const held = current.find((share) => share.participantId === id)?.ticks ?? 0;
    const next = Math.max(0, Math.min(held + units * TICKS_PER_UNIT, held + free));
    if (next === held) return;
    setAnnounce(`${first.description}: ${formatRoomTicks(next)} para ${nameOf(id)}`);
    write(first, [...current.filter((share) => share.participantId !== id), ...(next > 0 ? [{ participantId: id, ticks: next }] : [])]);
  }

  function tap() {
    haptics.selectionChanged();
    if (counted) { count(1); return; }
    if (single) { toggle(first); return; }
    if (everyone) {
      items.forEach((item) => write(item, marked ? [] : splitTicksEvenly(capacityOf(item), targets)));
      return;
    }
    // A free unit first. With none free, join the emptiest one once; the next tap leaves.
    const free = items.find((item) => idsOf(item).length === 0);
    if (free) { toggle(free); return; }
    if (!marked) { toggle(items.reduce((best, item) => (idsOf(item).length < idsOf(best).length ? item : best))); return; }
    items.filter(holdsAll).forEach(toggle);
  }

  const units = first.quantityMilliunits / 1000;
  const lineUnits = single ? units : items.length;
  const ownTicks = counted && !everyone ? sharesOf(first).find((share) => share.participantId === targets[0])?.ticks ?? 0 : 0;
  const freeTicks = counted && money ? money.byItem[first.id].remainingTicks : 0;
  const people = single ? peopleOf(first) : [];
  const together = !single && idsOf(first).length > 1 && items.every((item) => idsOf(item).join() === idsOf(first).join());
  const adjustable = props.host && single && !counted && people.length > 1;
  const expanded = adjustable && props.expanded;

  const amountId = everyone ? selfParticipantId : targets[0];
  const claimAmounts = single ? money?.byItem[first.id].claims ?? [] : [];
  const own = claimAmounts.find((claim) => claim.participantId === amountId);
  const sameForAll = claimAmounts.every((claim) => claim.amountCents === claimAmounts[0]?.amountCents);
  let amount: ReactNode = null;
  if (own && !expanded && (claimAmounts.length > 1 || counted)) {
    const figure = <Money cents={own.amountCents} size="sm" className="font-bold text-foreground" />;
    amount = everyone && sameForAll ? <>{figure} cada</> : <>{nameOf(amountId)} {figure}</>;
  }

  const rowLabel = !counted && single ? `${marked ? "Tirar" : "Marcar"} ${first.description}${whose}` : `Somar 1 ${first.description}${whose}`;

  return (
    <li className={cn("relative transition-colors first:rounded-t-2xl last:rounded-b-2xl [&:first-child>button]:rounded-t-2xl [&:last-child>button]:rounded-b-2xl", marked && "bg-primary/10")}>
      <button type="button" aria-label={rowLabel} aria-pressed={!counted && single ? marked : undefined} disabled={disabled} onClick={tap} className="absolute inset-0 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset active:bg-primary/10" />
      <div className="pointer-events-none flex min-h-16 items-center gap-3 px-3.5 py-2 [&_button]:pointer-events-auto">
        {props.showIcon && <ItemIcon icon={first.icon} />}
        <div className="min-w-0 flex-1">
          <p className="leading-5 font-semibold wrap-anywhere">{first.description}</p>
          <p className="flex flex-wrap gap-x-2.5 text-sm text-muted-foreground">
            <span className="whitespace-nowrap">{lineUnits !== 1 && `${formatRoomTicks(lineUnits * TICKS_PER_UNIT)} × `}<Money cents={first.unitPriceCents} size="sm" className="font-normal tracking-normal" /></span>
            {amount && <span className="whitespace-nowrap">{amount}</span>}
          </p>
        </div>
        {!counted && single && (
          <span className="-ml-2 flex items-center">
            {adjustable && (
              <Button type="button" variant="ghost" size="icon" className="relative z-10 rounded-full aria-expanded:bg-muted" aria-expanded={expanded} aria-label={`Dividir ${first.description} em partes diferentes`} disabled={disabled} onClick={() => { haptics.selectionChanged(); props.onToggleParts(); }}>
                <SlidersHorizontal aria-hidden="true" className="size-4.5" />
              </Button>
            )}
            <RoomFaces people={people} marked={ringed} roomSize={participants.length} />
          </span>
        )}
        {!counted && !single && together && (
          <span className="flex items-center gap-2 text-sm text-muted-foreground">
            {items.length} ×
            <RoomFaces people={peopleOf(first)} marked={ringed} roomSize={participants.length} />
          </span>
        )}
        {!counted && !single && !together && (
          <span className="flex max-w-[45%] flex-wrap items-center justify-end">
            {items.map((item, index) => (
              <button key={item.id} type="button" disabled={disabled} aria-pressed={holdsAll(item)} onClick={() => { haptics.selectionChanged(); toggle(item); }}
                aria-label={`${first.description} ${index + 1} de ${items.length}${idsOf(item).length > 0 ? `, de ${nameList.format(idsOf(item).map(nameOf))}` : ", sem dono"}`}
                className="relative z-10 flex h-11 min-w-12 items-center justify-center rounded-full px-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
                <RoomFaces people={peopleOf(item)} marked={ringed} roomSize={participants.length} />
              </button>
            ))}
          </span>
        )}
        {counted && (
          <span className="flex items-center gap-1">
            {ownTicks > 0 && (
              <>
                <Button type="button" variant="ghost" size="icon" className="relative z-10 rounded-full bg-muted" aria-label={`Tirar 1 ${first.description}${whose}`} disabled={disabled} onClick={() => { haptics.selectionChanged(); count(-1); }}>
                  <Minus aria-hidden="true" className="size-4.5" strokeWidth={2.5} />
                </Button>
                <span className="min-w-7 text-center text-lg font-bold tabular-nums">{formatRoomTicks(ownTicks)}</span>
              </>
            )}
            {freeTicks > 0 && <EmptyPlace className={cn(ownTicks > 0 && "border-solid border-primary bg-primary text-primary-foreground")} />}
          </span>
        )}
      </div>
      {counted && <CountedUnits item={first} shares={sharesOf(first)} participants={participants} ringed={ringed} inset={props.showIcon} nameOf={nameOf} />}
      {expanded && (
        <RoomPartsEditor
          item={first}
          people={people}
          shares={sharesOf(first)}
          labels={props.labels}
          selfParticipantId={selfParticipantId}
          previewCents={(shares) => props.previewCents(first.id, shares)}
          disabled={disabled}
          onSave={(shares) => props.onShares(first, shares)}
        />
      )}
      {props.error && <p role="alert" className="px-3.5 pb-2 text-sm text-destructive-text">{props.error}</p>}
      <span role="status" className="sr-only">{announce}</span>
    </li>
  );
}

/** A small face per counted unit, and how many are still free. */
function CountedUnits({ item, shares, participants, ringed, inset, nameOf }: {
  item: AssignmentRoomItem;
  shares: readonly AssignmentRoomClaim[];
  participants: readonly AssignmentRoomParticipant[];
  ringed: readonly string[];
  inset: boolean;
  nameOf: (id: string) => string;
}) {
  const held = shares.reduce((sum, share) => sum + share.ticks, 0);
  const freeTicks = capacityOf(item) - held;
  const owners = participants.flatMap((person) => {
    const share = shares.find((claim) => claim.participantId === person.id);
    return share ? [{ person, ticks: share.ticks }] : [];
  });
  return (
    <div className={cn("pointer-events-none flex flex-wrap items-center gap-x-3 gap-y-1 px-3.5 pb-2.5 text-sm text-muted-foreground", inset && "pl-[3.375rem]")}>
      {owners.map(({ person, ticks }) => (
        <span key={person.id} className={cn("flex items-center gap-1 tabular-nums", ringed.includes(person.id) && "font-bold text-foreground")}>
          <RoomParticipantAvatar id={person.id} person={person} size="xs" />
          <span className="sr-only">{nameOf(person.id)}: </span>
          {formatRoomTicks(ticks)}
        </span>
      ))}
      {freeTicks > 0 && <span>{formatRoomTicks(freeTicks)} sem dono</span>}
    </div>
  );
}
