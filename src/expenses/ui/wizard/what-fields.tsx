"use client";

import { useRef, type ReactNode } from "react";
import { AmountField } from "@/expenses/ui/wizard/amount-field";
import { Button } from "@/shared/ui/button";
import { AMOUNT_HINT } from "@/shared/ui/currency-input";
import { DateField } from "@/shared/ui/date-field";
import { friendlyDateLabel, toIsoDate } from "@/shared/ui/date-shortcuts";
import { Input } from "@/shared/ui/input";

export interface WhatFieldsProps {
  title: string;
  onTitleChange: (title: string) => void;
  occurredOn: string;
  onOccurredOnChange: (iso: string) => void;
  /** Null for a bill by items, whose total comes from the items. */
  amount: {
    cents: number;
    unread: string | undefined;
    onChange: (cents: number) => void;
    onUnread: (text: string) => void;
  } | null;
  /** Name and amount are both answered. */
  ready: boolean;
  onDone: () => void;
  /** Puts the cursor in the first empty field as soon as it shows. */
  autoFocus: boolean;
  /** Beside the date, such as the switch between one total and items. */
  aside?: ReactNode;
}

/** What it was, how much and when, on one card. */
export function WhatFields({
  title,
  onTitleChange,
  occurredOn,
  onOccurredOnChange,
  amount,
  ready,
  onDone,
  autoFocus,
  aside,
}: WhatFieldsProps) {
  const titleRef = useRef<HTMLInputElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const untitled = title.trim() === "";
  return (
    <form
      className="space-y-2 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) onDone();
      }}
      onKeyDown={(event) => {
        // Enter submits nothing while OK is disabled, so it goes to the field still missing.
        if (event.key !== "Enter" || ready || !(event.target instanceof HTMLInputElement)) return;
        event.preventDefault();
        if (untitled) titleRef.current?.focus();
        else if (amount) amountRef.current?.focus();
        else event.target.blur();
      }}
    >
      <Input
        ref={titleRef}
        aria-label="Nome da conta"
        placeholder="O que foi?"
        value={title}
        onChange={(event) => onTitleChange(event.target.value)}
        autoFocus={autoFocus && untitled}
        autoComplete="off"
        enterKeyHint={amount ? "next" : "done"}
        className="h-12 font-semibold fine-only:text-base"
      />
      {amount && (
        <div className="flex flex-wrap gap-2">
          <AmountField
            ref={amountRef}
            valueCents={amount.cents}
            onChangeCents={amount.onChange}
            unreadText={amount.unread}
            onUnreadText={amount.onUnread}
            autoFocus={autoFocus && !untitled && amount.cents === 0}
            enterKeyHint="done"
            className="flex-1 basis-44"
          />
          <Button type="submit" className="h-14 px-6 text-base large-text:grow" disabled={!ready}>
            OK
          </Button>
        </div>
      )}
      {amount?.unread !== undefined && (
        <p role="alert" className="px-1 text-sm text-destructive-text">
          {AMOUNT_HINT}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-x-2">
        <DateField
          label={`Data da conta: ${friendlyDateLabel(occurredOn, toIsoDate(new Date()))}`}
          variant="inline"
          value={occurredOn}
          onChange={onOccurredOnChange}
        />
        {aside}
      </div>
    </form>
  );
}
