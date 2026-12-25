"use client";

import { DoorOpen, Users } from "lucide-react";
import { roomModes } from "@/expenses/domain/receipt-review";
import type { ScannedItemsReviewProps } from "@/expenses/ui/receipt/scanned-items-review";
import type { ReceiptReview } from "@/expenses/ui/receipt/use-receipt-review";
import { Button } from "@/shared/ui/button";

function roomCaption(inGroup: boolean, inConversation: boolean): string {
  if (inConversation) return "A conversa recebe um aviso e cada um escolhe o seu.";
  if (inGroup) return "O grupo recebe um aviso e cada um escolhe o seu.";
  return "Cada um entra pelo QR ou link e escolhe o seu.";
}

type ReceiptReviewActionsProps = { review: ReceiptReview } & Pick<
  ScannedItemsReviewProps,
  "onConfirm" | "onShare" | "sharePending" | "shareError" | "inGroup" | "inConversation"
>;

export function ReceiptReviewActions({
  review,
  onConfirm,
  onShare,
  sharePending = false,
  shareError,
  inGroup = false,
  inConversation = false,
}: ReceiptReviewActionsProps) {
  const { occurredOn, rows } = review;

  function createRoom() {
    const receipt = review.corrected();
    if (receipt === null) review.showFirstProblem();
    else onShare(receipt, occurredOn, roomModes(rows));
  }

  function divideByHand() {
    const receipt = review.corrected();
    if (receipt === null) review.showFirstProblem();
    else onConfirm(receipt, occurredOn);
  }

  return (
    <footer className="pt-3">
      <Button
        type="button"
        className="h-12 w-full text-base font-semibold"
        onClick={createRoom}
        pending={sharePending}
        pendingLabel="Criando sala…"
        aria-describedby={shareError ? "room-share-error" : "room-share-caption"}
      >
        <DoorOpen aria-hidden="true" className="large-text:hidden" />
        Criar sala de divisão
      </Button>
      {shareError ? (
        <p id="room-share-error" role="alert" className="mt-2 text-center text-sm text-balance text-destructive-text">
          {shareError}
        </p>
      ) : (
        <p id="room-share-caption" className="mt-2 text-center text-sm text-balance text-muted-foreground">
          {roomCaption(inGroup, inConversation)}
        </p>
      )}
      <div className="my-4 flex items-center gap-4 text-sm text-muted-foreground">
        <span aria-hidden="true" className="h-px flex-1 bg-border" />
        ou
        <span aria-hidden="true" className="h-px flex-1 bg-border" />
      </div>
      <Button
        type="button"
        variant="outline"
        className="h-12 w-full text-base"
        onClick={divideByHand}
        disabled={sharePending}
      >
        <Users aria-hidden="true" className="large-text:hidden" />
        Dividir manualmente
      </Button>
    </footer>
  );
}
