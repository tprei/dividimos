"use client";

import { DoorOpen, Users } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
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
  const { chosenModes, occurredOn, splitModes } = review;
  const waitsForModes = chosenModes === null && splitModes.phase === "waiting";
  const [roomAsked, setRoomAsked] = useState(false);

  function createRoom() {
    const receipt = review.corrected();
    if (receipt !== null && waitsForModes) {
      setRoomAsked(true);
      return;
    }
    setRoomAsked(false);
    if (receipt === null || chosenModes === null) review.showFirstProblem({ room: true });
    else onShare(receipt, occurredOn, chosenModes);
  }

  const continueRoom = useEffectEvent(() => {
    if (roomAsked) createRoom();
  });
  useEffect(() => {
    if (!waitsForModes) continueRoom();
  }, [waitsForModes]);

  function divideByHand() {
    const receipt = review.corrected();
    if (receipt === null) review.showFirstProblem({ room: false });
    else onConfirm(receipt, occurredOn);
  }

  const creating = sharePending || (roomAsked && waitsForModes);

  return (
    <footer className="pt-3">
      <Button
        type="button"
        className="h-12 w-full text-base font-semibold"
        onClick={createRoom}
        pending={creating}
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
        disabled={creating}
      >
        <Users aria-hidden="true" className="large-text:hidden" />
        Dividir manualmente
      </Button>
    </footer>
  );
}
