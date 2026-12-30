import { namesInLine } from "@/people/domain/display-name";
import type { GuestRefund } from "@/settlements/domain/guest-refund";
import { formatBRL } from "@/shared/kernel/cents";
import { requestErrorMessage } from "@/shared/kernel/request-error";

export interface RefundNames {
  viewerId: string;
  /** Short name of anyone but the viewer. */
  nameOf: (personId: string) => string;
}

/** What a guest paid too much and what puts it right. `when` opens it, as in "Sem essa conta". */
export function refundSentence(refund: GuestRefund, when: string, { viewerId, nameOf }: RefundNames): string {
  const { guestId, owesCents, paidCents, refundCents, receiverIds, correction } = refund;
  const owes = owesCents > 0 ? `devia só ${formatBRL(owesCents)}` : "não devia nada";
  const start = `${when} ${nameOf(guestId)} ${owes}, e já`;
  const paid = `pagou ${formatBRL(paidCents)}`;
  if (correction === null) {
    const receivers = receiverIds.map((id) => (id === viewerId ? "você" : nameOf(id)));
    return `${start} ${paid} pra ${namesInLine(receivers)}. Peça pra quem recebeu corrigir o pagamento antes.`;
  }
  const paidMe = receiverIds.every((id) => id === viewerId);
  return `${start} ${paidMe ? "te " : ""}${paid}. Devolva ${formatBRL(refundCents)} e corrija o pagamento.`;
}

/** Why a correction stopped, with what is left to record when it stopped halfway. */
export function correctionErrorMessage(cause: unknown, missingCents: number): string {
  const message = requestErrorMessage(cause);
  return missingCents > 0 ? `${message} Falta registrar o pagamento de ${formatBRL(missingCents)}.` : message;
}
