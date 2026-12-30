"use client";

import { Check, HandCoins, Pencil, Trash2 } from "lucide-react";
import Image from "next/image";
import { billLine, type EventCopyContext, eventLine, paymentNames } from "@/conversations/domain/event-copy";
import { type EventPayment, paymentOf } from "@/conversations/domain/event-payload";
import type { GroupEvent } from "@/conversations/domain/message";
import type { EventRow } from "@/conversations/domain/timeline";
import { TimelineCard } from "@/conversations/ui/thread/timeline-card";
import type { GroupPerson } from "@/groups/domain/event-names";
import { GroupPersonAvatar } from "@/settlements/ui/balances/group-person-avatar";
import { usePaymentDetail } from "@/settlements/ui/balances/use-payment-detail";
import { Money } from "@/shared/ui/money";
import { MyPart } from "@/shared/ui/my-part";

export interface EventCardProps {
  events: EventRow;
  groupId: string;
  copy: EventCopyContext;
  personOf: (id: string) => GroupPerson | null;
  /** The payment this event recorded was undone later. */
  voided: boolean;
}

function BillCard({ event, copy }: { event: GroupEvent; copy: EventCopyContext }) {
  const { bill } = event;
  const title = event.expenseTitle ?? "Conta";
  const href = `/app/bill/${event.expenseId}`;
  const what = billLine(event, copy);
  if (event.kind === "expense_deleted") {
    return (
      <TimelineCard
        tone="gone"
        icon={<Trash2 className="text-muted-foreground" />}
        href={href}
        title={title}
        struck
        amount={<span className="text-sm leading-5 font-normal text-muted-foreground">{what}</span>}
        data-testid="event-expense-card"
      />
    );
  }
  const edited = event.kind === "expense_edited";
  const old = bill?.previousTotalCents ?? null;
  return (
    <TimelineCard
      tone={edited ? "change" : "bill"}
      icon={edited ? <Pencil className="text-info-text" /> : undefined}
      href={href}
      title={title}
      amount={bill && <Money cents={bill.totalCents} size="sm" />}
      detail={what}
      note={
        bill &&
        (old === null ? (
          <MyPart shareCents={bill.myShareCents} paidCents={bill.myPaidCents} size="sm" />
        ) : (
          <>
            era{" "}
            <s>
              <Money cents={old} size="sm" className="font-normal" />
            </s>
          </>
        ))
      }
      data-testid="event-expense-card"
    />
  );
}

function PaymentCard({
  event,
  payment,
  names,
  groupId,
  copy,
  personOf,
  voided,
}: Omit<EventCardProps, "events"> & {
  event: GroupEvent;
  payment: EventPayment;
  names: { payer: string; receiver: string };
}) {
  const { payer, toUserId, amountCents } = payment;
  const receiver = personOf(toUserId);
  const mine = toUserId === copy.viewerId || (payer.kind === "user" && payer.id === copy.viewerId);
  const cleared = !voided && mine && (event.clears === "pair" || (copy.isDm && event.clears === "group"));
  const detail = usePaymentDetail({
    groupId,
    settlementId: event.settlementId,
    meId: copy.viewerId,
    payer,
    toUserId,
    amountCents,
    voided,
  });
  return (
    <>
      <TimelineCard
        tone={voided ? "gone" : "payment"}
        icon={<HandCoins className={voided ? "text-muted-foreground" : "text-success-text"} />}
        onOpen={detail.open}
        struck={voided}
        title={
          <>
            {names.payer} pagou{" "}
            <span className="inline-flex max-w-full flex-wrap items-center gap-x-1 align-top">
              {receiver && (
                <span aria-hidden="true">
                  <GroupPersonAvatar person={receiver} size="xs" />
                </span>
              )}
              <span className="min-w-0 wrap-break-word">{names.receiver}</span>
            </span>
          </>
        }
        amount={
          <Money
            cents={amountCents}
            size="sm"
            tone={!voided && toUserId === copy.viewerId ? "positive" : "neutral"}
            className={voided ? "text-muted-foreground line-through" : undefined}
          />
        }
        detail={
          voided ? (
            "Desfeito"
          ) : cleared ? (
            <span className="inline-flex items-start gap-1">
              <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success-text" />
              Vocês estão quites
            </span>
          ) : undefined
        }
        data-testid="event-settlement-card"
      />
      {detail.surfaces}
    </>
  );
}

/** What the chat says when a payment leaves nobody owing anything. */
export function SettledCard() {
  return (
    <div
      data-testid="group-settled-card"
      className="gradient-mesh flex items-center gap-3 rounded-2xl border border-success/30 bg-card px-3 py-2"
    >
      <Image
        src="/images/celebrate/caneca.webp"
        alt=""
        width={56}
        height={56}
        unoptimized
        className="size-14 shrink-0"
      />
      <div className="min-w-0">
        <p className="text-base font-bold">Tudo acertado</p>
        <p className="text-sm text-muted-foreground">Ninguém deve nada nesse grupo</p>
      </div>
    </div>
  );
}

export function EventCard({ events, groupId, copy, personOf, voided }: EventCardProps) {
  const [event] = events;
  if (event.kind.startsWith("expense_") && event.expenseId !== null) return <BillCard event={event} copy={copy} />;
  const payment = event.kind === "settlement_recorded" ? paymentOf(event) : null;
  const names = payment && paymentNames(event, copy);
  if (payment && names) {
    return (
      <PaymentCard
        event={event}
        payment={payment}
        names={names}
        groupId={groupId}
        copy={copy}
        personOf={personOf}
        voided={voided}
      />
    );
  }
  const { lead, rest } = eventLine(events, copy);
  return (
    <p data-testid="event-sentence" className="py-2 text-sm leading-5 wrap-break-word text-muted-foreground">
      <span className="font-semibold text-foreground">{lead}</span> {rest}
    </p>
  );
}
