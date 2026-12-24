"use client";

import { ChevronDown } from "lucide-react";
import { useId, type ReactNode } from "react";
import { RoomClaimStepper, RoomQuantityFigure } from "@/components/assignment-room/room-claim-stepper";
import { RoomItemMenu } from "@/components/assignment-room/room-item-menu";
import { RoomParticipantAvatar } from "@/components/assignment-room/room-participant-avatar";
import { ComputedAmount, type ComputedAmountPerson } from "@/components/shared/computed-amount";
import { ItemIcon } from "@/components/shared/item-icon";
import { Money } from "@/components/shared/money";
import { Chip } from "@/components/ui/chip";
import { formatRoomTicks, isPartialUnitClaim, TICKS_PER_UNIT } from "@/lib/assignment-room-quantity";
import type { AmountExplanation } from "@/expenses/domain/amount-explanation";
import { cn } from "@/lib/utils";
import type { AssignmentRoomItem, AssignmentRoomParticipant } from "@/types/assignment-room";
import type { AssignmentItemSplitMode } from "@/expenses/domain/claim-mode";

export interface RoomItemOwner {
  participant: AssignmentRoomParticipant;
  ticks: number;
  ringStartPercent: number;
  ringPercent: number;
}

interface RoomItemRowBaseProps {
  item: AssignmentRoomItem;
  showIcon: boolean;
  availableTicks: number;
  pending: boolean;
  disabled: boolean;
}

export type RoomItemRowProps = RoomItemRowBaseProps & (
  | {
      role: "participant";
      ownTicks: number;
      amount: AmountExplanation | null;
      error: string | null;
      onClaim: (itemId: string, ticks: number) => void;
    }
  | {
      role: "host";
      owners: readonly RoomItemOwner[];
      quantityLabel: string;
      people: ReadonlyMap<string, ComputedAmountPerson>;
      explainOwnerAmount: (participantId: string) => AmountExplanation | null;
      expanded: boolean;
      editor: ReactNode;
      disclosureId: string;
      menuTriggerId: string;
      onToggleDetails: () => void;
      onSwitchMode: (splitMode: AssignmentItemSplitMode) => void;
      onAdjustValues: () => void;
      switching: boolean;
    }
);

function OwnerRing({ participant, ringStartPercent, ringPercent }: RoomItemOwner) {
  return (
    <span aria-hidden="true" className="relative inline-flex size-10 shrink-0 items-center justify-center">
      <svg viewBox="0 0 40 40" className="pointer-events-none absolute inset-0 size-full -rotate-90" fill="none">
        <circle cx="20" cy="20" r="18.75" strokeWidth="2.5" className="stroke-primary/20" />
        <circle cx="20" cy="20" r="18.75" strokeWidth="2.5" pathLength="100" strokeDasharray={`${ringPercent} 100`} strokeDashoffset={-ringStartPercent} className="stroke-primary" />
      </svg>
      <RoomParticipantAvatar id={participant.id} person={participant} size="sm" />
    </span>
  );
}

function UnitQuantity({ ticks }: { ticks: number }) {
  return <><RoomQuantityFigure quantity={formatRoomTicks(ticks)} /> {ticks > TICKS_PER_UNIT ? "unidades" : "unidade"}</>;
}

export function RoomItemRow(props: RoomItemRowProps) {
  const { item, showIcon, availableTicks, pending, disabled } = props;
  const detailId = useId();
  const ownershipId = useId();
  const icon = showIcon && <ItemIcon icon={item.icon} />;
  const inset = showIcon && "ml-9";
  const nameClass = "block text-base leading-5 font-bold wrap-anywhere";
  const unitPrice = <Money cents={item.unitPriceCents} size="sm" className="font-normal tracking-normal" />;

  if (props.role === "participant") {
    const amount = props.amount;
    return (
      <li className="px-4 py-2.5">
        <fieldset disabled={pending} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3">
          <div className="col-start-1 row-start-1 flex min-w-0 items-center gap-3">
            {icon}
            <div className="min-w-0">
              <p className={nameClass}>{item.description}</p>
              <p className="text-sm text-muted-foreground">{unitPrice} cada</p>
            </div>
          </div>
          <RoomClaimStepper itemId={item.id} itemName={item.description} quantityMilliunits={item.quantityMilliunits} savedTicks={props.ownTicks} availableTicks={availableTicks} disabled={disabled || pending} pending={pending} onClaim={props.onClaim}>
            {amount && isPartialUnitClaim(props.ownTicks) && (
              <p className={cn("col-span-2 row-start-2 mt-1.5 min-h-6 text-sm text-muted-foreground", inset)}>
                Você paga <ComputedAmount size="sm" label="Você paga" cents={amount.resultCents} explanation={amount} />
              </p>
            )}
          </RoomClaimStepper>
        </fieldset>
        {props.error && <p role="alert" className={cn("mt-2 text-sm text-destructive-text", inset)}>{props.error}</p>}
      </li>
    );
  }

  const { owners, people, expanded, editor } = props;
  const extraOwners = owners.length - 3;
  const showSummary = !expanded && !editor && (owners.length > 0 || availableTicks > 0);
  return (
    <li className="px-4 py-2">
      <div className="-mr-2 flex items-start gap-1">
        <button
          id={props.disclosureId}
          type="button"
          aria-label={item.description}
          aria-expanded={expanded || Boolean(editor)}
          aria-controls={expanded || editor ? detailId : undefined}
          aria-describedby={showSummary ? ownershipId : undefined}
          onClick={props.onToggleDetails}
          disabled={pending && Boolean(editor)}
          className="min-h-11 min-w-0 flex-1 rounded-xl text-left hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-primary-text"
        >
          <span className="flex min-h-11 items-center gap-3">
            {icon}
            <span className="min-w-0 flex-1 py-1">
              <span className={nameClass}>{item.description}</span>
              {!editor && <span className="block text-sm text-muted-foreground">{props.quantityLabel} × {unitPrice}</span>}
            </span>
            <Money cents={item.totalPriceCents} size="sm" className="text-muted-foreground" />
            <ChevronDown aria-hidden="true" className={cn("size-4 shrink-0 text-muted-foreground motion-safe:transition-transform", (expanded || editor) && "rotate-180")} />
          </span>
          {showSummary && (
            <span id={ownershipId} className={cn("-mt-0.5 flex flex-wrap items-center justify-end gap-1.5 pb-0.5", inset)}>
              {availableTicks > 0 && <Chip tone="warning" className="tabular-nums">{formatRoomTicks(availableTicks)} sem dono</Chip>}
              {owners.slice(0, 3).map((owner) => <OwnerRing key={owner.participant.id} {...owner} />)}
              {extraOwners > 0 && <span aria-hidden="true" className="rounded-full bg-muted px-1.5 text-xs font-semibold tabular-nums">+{extraOwners}</span>}
              {owners.length > 0 && <span className="sr-only">Quem pegou: {owners.map(({ participant }) => {
                const person = people.get(participant.id);
                return person?.isViewer ? "você" : person?.displayName ?? participant.displayName;
              }).join(", ")}</span>}
            </span>
          )}
        </button>
        <RoomItemMenu itemName={item.description} triggerId={props.menuTriggerId} splitMode="per_unit" disabled={disabled || pending} switching={props.switching} onSwitch={props.onSwitchMode} onAdjust={props.onAdjustValues} />
      </div>
      {editor ? (
        <div id={detailId} className="-mx-4 mt-2 border-t border-border">{editor}</div>
      ) : expanded && (
        <ul id={detailId} aria-label={`Quem pegou ${item.description}`} className={cn("mt-1 grid grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-x-2 gap-y-1", inset)}>
          {owners.map((owner) => {
            const { participant } = owner;
            const person = people.get(participant.id);
            const label = person?.displayName ?? participant.displayName;
            const amount = props.explainOwnerAmount(participant.id);
            return (
              <li key={participant.id} className="col-span-4 grid grid-cols-subgrid items-center">
                <OwnerRing {...owner} />
                <span className="min-w-0 py-1 text-sm font-semibold wrap-anywhere">{person?.isViewer ? "Você" : label}</span>
                <span className="text-right text-sm whitespace-nowrap text-muted-foreground tabular-nums"><UnitQuantity ticks={owner.ticks} /></span>
                {amount && <ComputedAmount size="sm" label={person?.isViewer ? "Você paga" : `Parte de ${label}`} cents={amount.resultCents} explanation={amount} className="justify-self-end" />}
              </li>
            );
          })}
          {availableTicks > 0 && (
            <li className="col-span-4 grid min-h-10 grid-cols-subgrid items-center text-sm text-muted-foreground">
              <span aria-hidden="true" className="size-10 rounded-full border border-dashed border-muted-foreground/50" />
              <span className="font-semibold">Sem dono</span>
              <span className="text-right whitespace-nowrap tabular-nums"><UnitQuantity ticks={availableTicks} /></span>
            </li>
          )}
        </ul>
      )}
    </li>
  );
}
