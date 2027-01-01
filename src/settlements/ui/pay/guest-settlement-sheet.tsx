import { useEffect, useEffectEvent, useRef, useState } from "react";
import toast from "react-hot-toast";
import {
  GroupRegisterPaymentSheet,
  type GroupPaymentProof,
  type GroupPaymentResult,
} from "@/settlements/ui/pay/group-register-payment-sheet";
import { haptics } from "@/shared/device/haptics";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import { onReceiptLanded, receiveFromGuest, type LandedReceipt } from "@/settlements/application/receive-from-guest";
import { selectGuestDebtCents, selectGuestReceiptCents } from "@/settlements/application/amount-owed";
import { selectMoneyRead, type MoneyRead } from "@/groups/application/money-read";
import { useAppStore } from "@/store/app-store";

interface GuestSettlementSheetProps {
  groupId: string;
  creditorId: string;
  guest: { id: string; name: string };
  onClose: () => void;
  proof?: GroupPaymentProof;
  /** For a screen that stays to say it, in place of the message at the top. */
  onRegistered?: () => void;
}

type GuestRefusal = "guest_claimed" | "guest_not_receivable";

function refusalCode(error: unknown): GuestRefusal | null {
  if (!(error instanceof RequestError)) return null;
  if (
    error.code === "guest_claimed" ||
    (error.code === "fact_rejected" && error.cause === "settlement_guest_claimed")
  ) {
    return "guest_claimed";
  }
  if (
    error.code === "guest_not_receivable" ||
    (error.code === "fact_rejected" && error.cause === "settlement_guest_former")
  ) {
    return "guest_not_receivable";
  }
  return null;
}

function liveRefusalOf(
  read: MoneyRead,
  receivableCents: number,
): "guest_balance_unconfirmed" | "guest_not_receivable" | null {
  if (read !== "ready") return "guest_balance_unconfirmed";
  return receivableCents === 0 ? "guest_not_receivable" : null;
}

export function GuestSettlementSheet({
  groupId,
  creditorId,
  guest,
  onClose,
  proof,
  onRegistered,
}: GuestSettlementSheetProps) {
  const inFlight = useRef(false);
  const [registeredCents, setRegisteredCents] = useState<number>();
  const [submission, setSubmission] = useState<
    { status: "idle" | "confirming" } | { status: "error"; message: string; refused: boolean }
  >({ status: "idle" });
  const moneyRead = useAppStore((s) => selectMoneyRead(s, groupId));
  const liveCents = useAppStore((s) => selectGuestReceiptCents(s, groupId, guest.id, creditorId));
  const liveRefusal = liveRefusalOf(moneyRead, liveCents);
  const unread = liveRefusal === "guest_balance_unconfirmed";
  const groupDebtCents = useAppStore((s) => selectGuestDebtCents(s, groupId, guest.id));
  const [lastRead, setLastRead] = useState({ amountCents: liveCents, groupDebtCents });
  if (!unread && (lastRead.amountCents !== liveCents || lastRead.groupDebtCents !== groupDebtCents)) {
    setLastRead({ amountCents: liveCents, groupDebtCents });
  }
  // The server's refusal stays authoritative until the sheet closes; the live
  // read may move under it as the snapshot refreshes.
  const serverRefusal = submission.status === "error" && submission.refused ? submission.message : null;
  const refused = serverRefusal !== null || liveRefusal === "guest_not_receivable";
  const submissionError = submission.status === "error" ? submission.message : undefined;
  const liveMessage = liveRefusal ? requestErrorMessage(new RequestError(liveRefusal)) : null;
  const errorMessage = serverRefusal ?? liveMessage ?? submissionError;
  const status = submission.status === "confirming" || errorMessage === undefined ? submission.status : "error";

  function finish(cents: number) {
    if (onRegistered === undefined) {
      onClose();
      return;
    }
    setSubmission({ status: "idle" });
    setRegisteredCents(cents);
    onRegistered();
  }

  const finishWhenLanded = useEffectEvent((landed: LandedReceipt) => {
    if (landed.groupId !== groupId || landed.guestId !== guest.id || landed.creditorId !== creditorId) return;
    inFlight.current = true;
    finish(landed.amountCents);
  });
  useEffect(() => onReceiptLanded((landed) => finishWhenLanded(landed)), []);

  async function handleConfirm({ amountCents, allowOverpay }: GroupPaymentResult) {
    if (inFlight.current || unread || refused) return;
    inFlight.current = true;
    setSubmission({ status: "confirming" });
    try {
      await receiveFromGuest({
        groupId,
        guestId: guest.id,
        creditorId,
        amountCents,
        allowOverpay,
      });
      haptics.success();
      if (onRegistered === undefined) toast.success("Pagamento registrado");
      finish(amountCents);
    } catch (error) {
      const refusal = refusalCode(error);
      setSubmission({
        status: "error",
        message: requestErrorMessage(refusal ? new RequestError(refusal) : error),
        refused: refusal !== null,
      });
      haptics.error();
    } finally {
      inFlight.current = false;
    }
  }

  return (
    <GroupRegisterPaymentSheet
      guestReceipt={{ ...guest, ...lastRead, unread, refused }}
      status={status}
      errorMessage={errorMessage}
      onConfirm={handleConfirm}
      onDismiss={onClose}
      onLeavePending={onClose}
      proof={proof}
      registeredCents={registeredCents}
    />
  );
}
