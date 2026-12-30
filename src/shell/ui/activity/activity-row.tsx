"use client";

import { DoorOpen, HandCoins, type LucideIcon, Pencil, ReceiptText, Trash2, Undo2 } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { billLine, type EventCopyContext, eventLine, paymentNames } from "@/conversations/domain/event-copy";
import { facesOf } from "@/conversations/domain/event-faces";
import { type EventPayment, paymentOf } from "@/conversations/domain/event-payload";
import type { GroupEvent } from "@/conversations/domain/message";
import type { EventRow } from "@/conversations/domain/timeline";
import { EventLines } from "@/conversations/ui/thread/event-lines";
import type { GroupPerson } from "@/groups/domain/event-names";
import { GroupPersonAvatar } from "@/settlements/ui/balances/group-person-avatar";
import { usePaymentDetail } from "@/settlements/ui/balances/use-payment-detail";
import { haptics } from "@/shared/device/haptics";
import { cn } from "@/shared/ui/cn";
import { Money } from "@/shared/ui/money";
import { MyPart } from "@/shared/ui/my-part";

export interface ActivityRowProps {
  events: EventRow;
  /** Where the event's group or conversation opens. */
  groupHref: string;
  copy: EventCopyContext;
  personOf: (id: string) => GroupPerson | null;
  /** The payment this event recorded was undone later. */
  voided: boolean;
  /** The payment is still in the group's ledger here, so its people may undo it. */
  undoable: boolean;
}

interface Badge {
  icon: LucideIcon;
  className: string;
}

const GONE = "bg-muted text-muted-foreground";
const BADGES: Partial<Record<GroupEvent["kind"], Badge>> = {
  expense_created: { icon: ReceiptText, className: "bg-info-text text-card" },
  expense_restored: { icon: ReceiptText, className: "bg-info-text text-card" },
  expense_edited: { icon: Pencil, className: "bg-info-text text-card" },
  expense_deleted: { icon: Trash2, className: GONE },
  settlement_recorded: { icon: HandCoins, className: "bg-success text-success-foreground" },
  settlement_voided: { icon: Undo2, className: GONE },
  assignment_room_opened: { icon: DoorOpen, className: "bg-primary text-primary-foreground" },
};

const ROW = "flex w-full items-center gap-3 px-3 py-2.5 text-left";
const TAPPABLE =
  "outline-none transition-colors hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring motion-safe:transition-transform motion-safe:active:scale-[0.98]";

function Faces({ people, badge }: { people: readonly GroupPerson[]; badge: Badge | undefined }) {
  const [front, behind] = people;
  if (front && behind) {
    return (
      <span aria-hidden="true" className="flex shrink-0 -space-x-4">
        <GroupPersonAvatar person={behind} size="xs" className="ring-2 ring-card" />
        <GroupPersonAvatar person={front} size="xs" className="ring-2 ring-card" />
      </span>
    );
  }
  return (
    <span aria-hidden="true" className="relative flex size-8 shrink-0">
      {front && <GroupPersonAvatar person={front} />}
      {badge && (
        <span
          className={cn(
            "absolute -right-1.5 -bottom-1.5 flex size-5 items-center justify-center rounded-full ring-2 ring-card",
            badge.className,
          )}
        >
          <badge.icon className="size-3" />
        </span>
      )}
    </span>
  );
}

function PaymentRow({
  event,
  payment,
  names,
  groupId,
  copy,
  faces,
  voided,
  undoable,
}: {
  event: GroupEvent;
  payment: EventPayment;
  names: { payer: string; receiver: string };
  groupId: string;
  copy: EventCopyContext;
  faces: ReactNode;
  voided: boolean;
  undoable: boolean;
}) {
  const { payer, toUserId, amountCents } = payment;
  const mine = toUserId === copy.viewerId || (payer.kind === "user" && payer.id === copy.viewerId);
  const detail = usePaymentDetail({
    groupId,
    settlementId: event.settlementId,
    meId: copy.viewerId,
    payer,
    toUserId,
    amountCents,
    voided: voided || !undoable,
  });
  let outcome: string | undefined;
  if (voided) outcome = "Desfeito";
  else if (event.clears === "group" && !copy.isDm) outcome = "Tudo acertado";
  else if (event.clears && mine) outcome = "Vocês estão quites";
  return (
    <>
      <button
        type="button"
        data-testid="activity-view-settlement"
        className={cn(ROW, TAPPABLE)}
        onClick={(click) => {
          haptics.tap();
          detail.open(click.currentTarget);
        }}
      >
        {faces}
        <span className="min-w-0 flex-1">
          <EventLines
            title={`${names.payer} pagou ${names.receiver}`}
            struck={voided}
            amount={
              <Money
                cents={amountCents}
                size="sm"
                tone={!voided && toUserId === copy.viewerId ? "positive" : "neutral"}
                className={voided ? "text-muted-foreground line-through" : undefined}
              />
            }
            detail={outcome}
          />
        </span>
      </button>
      {detail.surfaces}
    </>
  );
}

function BillLines({ event, copy }: { event: GroupEvent; copy: EventCopyContext }) {
  const { bill } = event;
  const deleted = event.kind === "expense_deleted";
  const old = bill?.previousTotalCents ?? null;
  return (
    <EventLines
      title={event.expenseTitle ?? "Conta"}
      struck={deleted}
      amount={
        bill && (
          <>
            {old !== null && !deleted && (
              <s className="font-normal text-muted-foreground">
                <Money cents={old} size="sm" className="font-normal" />
              </s>
            )}{" "}
            <Money
              cents={bill.totalCents}
              size="sm"
              className={deleted ? "text-muted-foreground line-through" : undefined}
            />
          </>
        )
      }
      detail={billLine(event, copy)}
      note={bill && !deleted && <MyPart shareCents={bill.myShareCents} paidCents={bill.myPaidCents} size="sm" />}
    />
  );
}

/** One thing that happened: what it was, the money in it, and the viewer's part. */
export function ActivityRow({ events, groupHref, copy, personOf, voided, undoable }: ActivityRowProps) {
  const [event] = events;
  const faces = (
    <Faces
      people={facesOf(events, personOf)}
      badge={voided ? { icon: HandCoins, className: GONE } : BADGES[event.kind]}
    />
  );
  const payment = event.kind === "settlement_recorded" ? paymentOf(event) : null;
  const names = payment && paymentNames(event, copy);
  if (payment && names) {
    return (
      <PaymentRow
        event={event}
        payment={payment}
        names={names}
        groupId={event.groupId}
        copy={copy}
        faces={faces}
        voided={voided}
        undoable={undoable}
      />
    );
  }

  const isBill = event.kind.startsWith("expense_") && event.expenseId !== null;
  const { lead, rest } = eventLine(events, copy);
  const content = (
    <>
      {faces}
      <span className="min-w-0 flex-1">
        {isBill ? (
          <BillLines event={event} copy={copy} />
        ) : (
          <span className="block text-sm leading-5 wrap-break-word text-muted-foreground">
            <span className="font-semibold text-foreground">{lead}</span> {rest}
          </span>
        )}
      </span>
    </>
  );
  if (!isBill && event.kind !== "assignment_room_opened") return <div className={cn(ROW, "min-h-13")}>{content}</div>;
  return (
    <Link
      href={isBill ? `/app/bill/${event.expenseId}` : groupHref}
      className={cn(ROW, "min-h-13", TAPPABLE)}
      onClick={() => haptics.tap()}
    >
      {content}
    </Link>
  );
}
