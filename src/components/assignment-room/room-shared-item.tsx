"use client";

import { Check, ChevronDown, Plus, UserMinus, UserPlus } from "lucide-react";
import { useId, useState } from "react";
import { RoomItemMenu } from "@/components/assignment-room/room-item-menu";
import { RoomParticipantAvatar } from "@/components/assignment-room/room-participant-avatar";
import { AvatarStack } from "@/components/shared/avatar-stack";
import { BrandMark } from "@/components/shared/brand-mark";
import { ComputedAmount, type ComputedAmountPerson } from "@/components/shared/computed-amount";
import { ItemIcon } from "@/components/shared/item-icon";
import { Money } from "@/components/shared/money";
import { ChoiceChip } from "@/components/ui/choice-chip";
import { PillButton } from "@/components/ui/pill-button";
import { haptics } from "@/hooks/use-haptics";
import type { AmountExplanation } from "@/expenses/domain/amount-explanation";
import { cn } from "@/lib/utils";
import type { AssignmentRoomItem, AssignmentRoomParticipant } from "@/types/assignment-room";
import type { AssignmentItemSplitMode } from "@/expenses/domain/claim-mode";

export interface RoomShareAmount {
  explanation: AmountExplanation;
  memberIds: readonly string[];
}

interface RoomSharedItemBaseProps {
  item: AssignmentRoomItem;
  showIcon: boolean;
  members: readonly AssignmentRoomParticipant[];
  selfParticipantId: string;
  people: ReadonlyMap<string, ComputedAmountPerson>;
  pending: boolean;
  disabled: boolean;
  onMembershipChange: (itemId: string, participantId: string, member: boolean) => void;
}

export type RoomSharedItemProps = RoomSharedItemBaseProps & (
  | { role: "participant"; amount: AmountExplanation | null; error: string | null }
  | {
      role: "host";
      participants: readonly AssignmentRoomParticipant[];
      amounts: readonly RoomShareAmount[];
      menuTriggerId: string;
      onSwitchMode: (splitMode: AssignmentItemSplitMode) => void;
      onAdjustValues: () => void;
      switching: boolean;
    }
);

const names = new Intl.ListFormat("pt-BR", { style: "long", type: "conjunction" });
const chipFocus = "rounded-full focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary-text";

function memberNames(ids: readonly string[], people: RoomSharedItemBaseProps["people"]): string {
  return names.format(ids.flatMap((id, index) => {
    const person = people.get(id);
    if (!person) return [];
    if (person.isViewer) return index === 0 ? "Você" : "você";
    return person.displayName;
  }));
}

function MemberSummary({ members, people }: Pick<RoomSharedItemBaseProps, "members" | "people">) {
  if (members.length === 0) return <span className="text-sm text-muted-foreground">Ninguém entrou ainda</span>;
  return (
    <>
      <span aria-hidden="true" className="shrink-0">
        <AvatarStack className="space-x-0 gap-0.5" people={members.map((person) => ({ ...person, name: person.displayName }))} />
      </span>
      <span className="min-w-0 text-sm font-semibold wrap-anywhere">{memberNames(members.map(({ id }) => id), people)}</span>
    </>
  );
}

export function RoomSharedItem(props: RoomSharedItemProps) {
  const { item, showIcon, members, people, selfParticipantId, disabled, pending, onMembershipChange } = props;
  const [expanded, setExpanded] = useState(false);
  const nameId = useId();
  const amountId = useId();
  const panelId = useId();
  const inset = showIcon && "ml-9";
  const membershipDisabled = disabled || pending;
  const [changingParticipantId, setChangingParticipantId] = useState<string | null>(null);

  function changeMembership(participantId: string, member: boolean) {
    haptics.selectionChanged();
    setChangingParticipantId(participantId);
    onMembershipChange(item.id, participantId, member);
  }

  const title = (
    <>
      {showIcon && <ItemIcon icon={item.icon} />}
      <p id={nameId} className="min-w-0 flex-1 leading-5 font-bold wrap-anywhere">{item.description}</p>
    </>
  );

  if (props.role === "participant") {
    const joined = members.some(({ id }) => id === selfParticipantId);
    const Icon = joined ? UserMinus : UserPlus;
    return (
      <li className="px-4 py-3.5">
        <div className="-my-2 flex min-h-11 items-center gap-3">
          {title}
          <PillButton
            tone={joined ? "outline" : "primary"}
            aria-describedby={props.amount ? `${nameId} ${amountId}` : nameId}
            disabled={disabled}
            pending={pending}
            className={cn(chipFocus, "[&>span]:px-3 [&>span]:text-sm [&>span]:font-bold", !joined && "[&>span]:bg-primary/10 dark:[&>span]:bg-primary/15")}
            onClick={() => changeMembership(selfParticipantId, !joined)}
          >
            <Icon aria-hidden="true" />
            {joined ? "Sair" : <span className="group-hover/pill:text-foreground group-active/pill:text-foreground">Entrar</span>}
          </PillButton>
        </div>
        <div className={cn("mt-2 flex items-center gap-2", inset)}>
          <MemberSummary members={members} people={people} />
        </div>
        {props.amount && (
          <p id={amountId} className={cn("mt-1.5 min-h-6 text-sm text-muted-foreground", inset)}>
            {joined ? "Você paga" : "Se entrar, você paga"}{" "}
            <ComputedAmount size="sm" label="Por pessoa" cents={props.amount.resultCents} explanation={props.amount} people={people} />
          </p>
        )}
        {props.error && <p role="alert" className={cn("mt-2 text-sm text-destructive-text", inset)}>{props.error}</p>}
      </li>
    );
  }

  const amounts = props.amounts.map(({ explanation, memberIds }) => (
    <span key={explanation.resultCents} className="block min-h-6 text-sm text-muted-foreground">
      {props.amounts.length > 1 && <>{memberNames(memberIds, people)}: </>}
      <ComputedAmount size="sm" label="Por pessoa" cents={explanation.resultCents} explanation={explanation} people={people} />
      {props.amounts.length === 1 && " cada"}
    </span>
  ));

  return (
    <li className="px-4 py-3">
      <div className="-my-1 -mr-2 flex min-h-11 items-center gap-3">
        {title}
        <Money cents={item.totalPriceCents} size="sm" className="text-muted-foreground" />
        <RoomItemMenu itemName={item.description} triggerId={props.menuTriggerId} splitMode="shared" disabled={membershipDisabled} switching={props.switching} onSwitch={props.onSwitchMode} onAdjust={props.onAdjustValues} />
      </div>
      <div className={cn("mt-1.5 flex flex-wrap items-center gap-x-3", inset)}>
        <button
          type="button"
          aria-label={`Quem divide ${item.description}`}
          aria-expanded={expanded}
          aria-controls={expanded ? panelId : undefined}
          className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-xl text-left focus-visible:outline-2 focus-visible:outline-primary-text"
          onClick={() => setExpanded(!expanded)}
        >
          <span className="flex min-w-0 flex-1 items-center gap-2">
            {expanded ? (
              <span className="text-sm font-semibold">{members.length === 1 ? "1 pessoa" : `${members.length} pessoas`}</span>
            ) : <MemberSummary members={members} people={people} />}
          </span>
          <ChevronDown aria-hidden="true" className={cn("size-4 shrink-0 text-muted-foreground motion-safe:transition-transform", expanded && "rotate-180")} />
        </button>
        {expanded && props.amounts.length === 1 && amounts}
      </div>
      {(!expanded || props.amounts.length > 1) && amounts.length > 0 && <div className={cn("mt-1", inset)}>{amounts}</div>}
      {expanded && (
        <div id={panelId} role="group" aria-label={`Quem divide ${item.description}`} className="mt-0.5 flex flex-wrap gap-x-1.5">
          {props.participants.map((participant) => {
            const selected = members.some(({ id }) => id === participant.id);
            const person = people.get(participant.id);
            const label = person?.isViewer ? "Você" : person?.displayName ?? participant.displayName;
            const Icon = selected ? Check : Plus;
            return (
              <ChoiceChip key={participant.id} selected={selected} size="sm" disabled={membershipDisabled} className={cn(chipFocus, "max-w-full")} onClick={() => changeMembership(participant.id, !selected)}>
                <span aria-hidden="true" className={cn("shrink-0", !selected && "grayscale")}><RoomParticipantAvatar id={participant.id} person={participant} size="xs" /></span>
                <span className="truncate" title={participant.displayName}>{label}</span>
                {pending && changingParticipantId === participant.id ? <BrandMark state="working" className="size-4" /> : <Icon aria-hidden="true" className="size-4 shrink-0" />}
              </ChoiceChip>
            );
          })}
        </div>
      )}
    </li>
  );
}
