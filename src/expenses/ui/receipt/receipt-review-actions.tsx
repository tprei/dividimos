"use client";

import { DoorOpen, Users } from "lucide-react";
import type { ScannedItemsReviewProps } from "@/expenses/ui/receipt/scanned-items-review";
import { SplitModeSuggestionStatus } from "@/expenses/ui/receipt/split-mode-suggestion-status";
import type { ReceiptReview } from "@/expenses/ui/receipt/use-receipt-review";
import { AvatarStack } from "@/people/ui/avatar-stack";
import { Button } from "@/shared/ui/button";
import { Money } from "@/shared/ui/money";

function roomShareCaption(inGroup: boolean, inConversation: boolean): string {
  if (inConversation) return "A conversa recebe um aviso e cada um escolhe o que consumiu.";
  if (inGroup) return "O grupo recebe um aviso e cada pessoa escolhe o que consumiu.";
  return "Cada pessoa entra pelo QR ou link e escolhe o que consumiu.";
}

type ReceiptReviewActionsProps = { review: ReceiptReview } & Pick<
  ScannedItemsReviewProps,
  | "participants"
  | "onConfirm"
  | "onShare"
  | "sharePending"
  | "shareError"
  | "inGroup"
  | "inConversation"
  | "onManageParticipants"
>;

/** Open a room so everyone claims their items, or divide them by hand. */
export function ReceiptReviewActions({
  review,
  participants,
  onConfirm,
  onShare,
  onManageParticipants,
  sharePending = false,
  shareError,
  inGroup = false,
  inConversation = false,
}: ReceiptReviewActionsProps) {
  const { chosenModes, needsModes, occurredOn, splitModes, totals } = review;
  const roomShareBlocked = !inGroup && participants.length > 1;
  const canShare =
    totals.valid &&
    !roomShareBlocked &&
    !sharePending &&
    chosenModes !== null &&
    (!needsModes || splitModes.phase !== "waiting");
  const canConfirm = participants.length >= 2 && totals.valid;

  function share() {
    const receipt = review.corrected();
    if (canShare && receipt && chosenModes) onShare(receipt, occurredOn, chosenModes);
  }

  function divideByHand() {
    const receipt = review.corrected();
    if (canConfirm && receipt && !sharePending) onConfirm(receipt, occurredOn);
  }

  return (
    <footer>
      <SplitModeSuggestionStatus
        phase={splitModes.phase}
        collapsed={
          !needsModes ||
          (splitModes.phase === "landed" && splitModes.landedStatusCollapsed) ||
          (splitModes.phase === "failed" && chosenModes !== null)
        }
      />
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div>
            <p className="text-xs text-muted-foreground">Total</p>
            <Money cents={totals.totalCents} className="text-xl font-bold" />
          </div>
          <Button
            className="min-h-11 text-base font-bold max-[359px]:w-full"
            onClick={share}
            disabled={!canShare}
            pending={sharePending}
            pendingLabel="Criando sala…"
            aria-describedby={
              [roomShareBlocked && "room-share-blocked", shareError && "room-share-error"]
                .filter(Boolean)
                .join(" ") || undefined
            }
          >
            <DoorOpen aria-hidden="true" />
            Criar sala de divisão
          </Button>
        </div>
        {roomShareBlocked && (
          <p id="room-share-blocked" className="text-center text-xs leading-4 text-muted-foreground">
            Você adicionou pessoas para dividir manualmente. Remova essas pessoas para criar uma sala.
          </p>
        )}
        {shareError && (
          <p id="room-share-error" role="alert" className="text-center text-sm text-destructive">
            {shareError}
          </p>
        )}
        <p className="text-center text-xs leading-4 text-muted-foreground">
          {roomShareCaption(inGroup, inConversation)}
        </p>
        <div className="flex items-center gap-3">
          <div className="h-px flex-1 bg-border" />
          <span className="text-xs text-muted-foreground">ou</span>
          <div className="h-px flex-1 bg-border" />
        </div>
        <Button
          variant="outline"
          className="w-full"
          onClick={divideByHand}
          disabled={!canConfirm || sharePending}
        >
          Dividir manualmente
        </Button>
        <p className="text-center text-xs leading-4 text-muted-foreground">
          Você escolhe os itens de cada pessoa.
        </p>
        {participants.length < 2 && (
          <p className="text-center text-xs leading-4 text-muted-foreground">
            Adicione pelo menos uma pessoa para dividir manualmente.
          </p>
        )}
        <button
          type="button"
          onClick={onManageParticipants}
          disabled={sharePending}
          className="flex min-h-14 w-full items-center justify-between gap-3 rounded-xl border px-4 text-left transition-colors hover:bg-muted/40"
        >
          <span className="flex min-w-0 items-center gap-2">
            <Users className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 truncate text-sm font-semibold">
              {participants.length > 1 ? "Gerenciar pessoas" : "Adicionar pessoas"}
            </span>
          </span>
          <span className="flex min-w-0 items-center gap-2">
            {participants.length > 1 && (
              <span className="min-w-0 truncate text-sm text-muted-foreground">
                {participants.map((person) => person.name.split(" ")[0]).join(", ")}
              </span>
            )}
            <AvatarStack people={participants} />
          </span>
        </button>
      </div>
    </footer>
  );
}
