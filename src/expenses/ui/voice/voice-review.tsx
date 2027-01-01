"use client";

import { motion, useReducedMotion } from "framer-motion";
import { AlertTriangle } from "lucide-react";
import { useCallback, useState } from "react";
import type { VoiceCandidate } from "@/expenses/application/voice-people";
import { Row, VoiceTicket } from "@/expenses/ui/voice/voice-preview";
import { VoiceReviewParticipants } from "@/expenses/ui/voice/voice-review-participants";
import { useVoiceParticipantMatches } from "@/expenses/ui/voice/use-voice-participant-matches";
import { DiscardDraftDialog } from "@/expenses/ui/wizard/discard-draft-dialog";
import { Money } from "@/shared/ui/money";
import { Button } from "@/shared/ui/button";
import { CurrencyInput } from "@/shared/ui/currency-input";
import { Input } from "@/shared/ui/input";
import { useBackHandler } from "@/shared/device/use-back-handler";
import { haptics } from "@/shared/device/haptics";
import { useUnsavedWarning } from "@/shared/device/use-unsaved-warning";
import { fade, popIn } from "@/shared/ui/animations";
import { formatBRL } from "@/shared/kernel/cents";
import { formatExpenseQuantity, type ExpenseQuantity } from "@/shared/kernel/quantity";
import { cn } from "@/shared/ui/cn";
import type { SpokenExpense } from "@/expenses/domain/parsed-expense";
import type { Person } from "@/people/domain/person";

export type ResolvedParticipant =
  | { type: "member"; userId: string; handle: string; name: string; avatarUrl?: string | null }
  | { type: "guest"; name: string; /** Absent when they are new. */ guestId?: string };

export interface VoiceReviewProps {
  result: SpokenExpense;
  me: Person;
  people?: VoiceCandidate[];
  inGroup?: boolean;
  onConfirm: (result: SpokenExpense, resolvedParticipants: ResolvedParticipant[]) => void;
  onCancel: () => void;
}

const editableValue =
  "min-h-11 min-w-0 max-w-full rounded-lg px-2 text-right underline decoration-muted-foreground/50 decoration-dotted underline-offset-4 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function onePerPerson(participants: ResolvedParticipant[]): ResolvedParticipant[] {
  const seen = new Set<string>();
  return participants.filter((participant) => {
    const id = participant.type === "guest" ? participant.guestId : participant.userId;
    if (id === undefined) return true;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

export function VoiceReview({ result, me, people = [], inGroup = false, onConfirm, onCancel }: VoiceReviewProps) {
  const reduceMotion = useReducedMotion();
  const [title, setTitle] = useState(result.title);
  const [editingTitle, setEditingTitle] = useState(false);
  const [amountCents, setAmountCents] = useState(result.amountCents);
  const [editingAmount, setEditingAmount] = useState(false);
  const [merchant, setMerchant] = useState(result.merchantName ?? "");
  const [dirty, setDirty] = useState(false);
  const matches = useVoiceParticipantMatches({ result, me, people, markDirty: () => setDirty(true) });
  const { resolved } = matches;
  const [discardOpen, setDiscardOpen] = useState(false);
  const requestBack = () => (dirty ? setDiscardOpen(true) : onCancel());
  useBackHandler(dirty && !discardOpen, requestBack);
  useUnsavedWarning(dirty);

  const handleConfirm = useCallback(() => {
    haptics.success();
    onConfirm(
      {
        ...result,
        title: title || result.title,
        amountCents: amountCents > 0 ? amountCents : result.amountCents,
        merchantName: merchant || result.merchantName,
      },
      onePerPerson(resolved.filter((participant): participant is ResolvedParticipant => participant !== null)),
    );
  }, [result, title, amountCents, merchant, resolved, onConfirm]);

  const needsAmount = result.amountCents === 0 && result.expenseType === "single_amount" && amountCents === 0;
  const hasUnresolved = result.participants.length > 0 && resolved.some((participant) => participant === null);

  return (
    <div className="space-y-3" onChangeCapture={() => setDirty(true)}>
      <VoiceTicket title="Confira sua conta">
        <Row label="O quê" fillKey="title" className="py-0">
          {editingTitle ? (
            <Input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              onBlur={() => setEditingTitle(false)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  setEditingTitle(false);
                }
              }}
              aria-label="Nome da conta"
              autoFocus
              className="text-right"
            />
          ) : (
            <button
              type="button"
              aria-label={`Nome da conta: ${title || "Sem título"}`}
              onClick={() => setEditingTitle(true)}
              className={cn(editableValue, "truncate text-base font-semibold")}
            >
              {title || "Sem título"}
            </button>
          )}
        </Row>
        <Row
          label="Quanto"
          fillKey="amount"
          className="items-start py-0 [&>dt]:pt-3"
          valueClassName="flex-1 [&>div]:w-full"
        >
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 justify-end gap-2">
              {editingAmount ? (
                <>
                  <CurrencyInput
                    valueCents={amountCents}
                    onChangeCents={setAmountCents}
                    onBlur={() => setEditingAmount(false)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        setEditingAmount(false);
                      }
                    }}
                    aria-label="Valor total"
                    autoFocus
                    className="min-w-0 w-full text-right"
                  />
                  <Button
                    type="button"
                    className="shrink-0"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => setEditingAmount(false)}
                  >
                    OK
                  </Button>
                </>
              ) : (
                <button
                  type="button"
                  aria-label={`Valor total: ${formatBRL(amountCents)}`}
                  onClick={() => setEditingAmount(true)}
                  className={editableValue}
                >
                  <Money cents={amountCents} className="text-lg font-bold" />
                </button>
              )}
            </div>
            {result.items.length > 0 && (
              <ul aria-label="Itens" className="mt-1 divide-y divide-dashed divide-border">
                {result.items.map((item, index) => (
                  <li
                    key={index}
                    className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-2 text-sm"
                  >
                    <div className="min-w-0 flex-1 basis-24">
                      <p className="break-words font-medium">{item.description}</p>
                      {item.quantity > 1000 && (
                        <p className="text-xs text-muted-foreground">
                          {formatExpenseQuantity(item.quantity as ExpenseQuantity)}x {formatBRL(item.unitPriceCents)}{" "}
                          un.
                        </p>
                      )}
                    </div>
                    <Money cents={item.totalCents} className="ml-auto font-semibold" />
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Row>
        {(result.merchantName || merchant) && (
          <Row label="Onde" fillKey="merchant">
            <Input
              value={merchant}
              onChange={(event) => setMerchant(event.target.value)}
              aria-label="Estabelecimento"
              placeholder="Nome do local"
              className="text-right"
            />
          </Row>
        )}
        <Row
          label="Com quem"
          fillKey="participants"
          className="items-start [&>dt]:pt-3"
          valueClassName="flex-1 [&>div]:w-full"
        >
          <VoiceReviewParticipants participants={result.participants} me={me} inGroup={inGroup} matches={matches} />
        </Row>
      </VoiceTicket>
      <div aria-live="polite" className="space-y-2">
        {needsAmount && (
          <p className="flex items-center gap-2 rounded-xl bg-warning/10 px-3 py-2 text-sm text-warning-text">
            <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
            Informe o valor antes de confirmar
          </p>
        )}
        {hasUnresolved && (
          <p className="flex items-center gap-2 rounded-xl bg-warning/10 px-3 py-2 text-sm text-warning-text">
            <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
            Atribua todos os participantes antes de confirmar
          </p>
        )}
      </div>
      <motion.div variants={reduceMotion ? fade : popIn} initial="hidden" animate="visible" className="space-y-1">
        <Button type="button" className="w-full" disabled={needsAmount || hasUnresolved} onClick={handleConfirm}>
          Confirmar
        </Button>
        <Button type="button" variant="ghost" className="w-full" onClick={requestBack}>
          Voltar
        </Button>
      </motion.div>
      <DiscardDraftDialog
        open={discardOpen}
        draftTitle={title}
        itemCount={result.items.length}
        totalCents={amountCents}
        mode="banner-discard"
        onKeep={() => setDiscardOpen(false)}
        onDiscard={onCancel}
      />
    </div>
  );
}
