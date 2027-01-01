import { namesInLine } from "@/people/domain/display-name";
import { formatBRL } from "@/shared/kernel/cents";

/** What one guest paid and what the viewer gives back. */
export interface RefundLine {
  guestId: string;
  name: string;
  /** Everything they paid in the group, to anybody. */
  paidCents: number;
  /** What the viewer gives back in total. */
  refundCents: number;
  /** The part of it that somebody else received. It goes on a refund bill. */
  beyondReceivedCents: number;
}

export function refundLinesOf(
  refunds: readonly Omit<RefundLine, "name">[],
  nameOf: (personId: string) => string,
): RefundLine[] {
  return refunds.map(({ guestId, paidCents, refundCents, beyondReceivedCents }) => ({
    guestId,
    name: nameOf(guestId),
    paidCents,
    refundCents,
    beyondReceivedCents,
  }));
}

export const TOO_MANY_PAYMENTS = "São pagamentos demais pra mudar de uma vez. Desfaça alguns no grupo antes.";

export function correctionTitle(lines: readonly RefundLine[]): string {
  const names = namesInLine(lines.map(({ name }) => name));
  return lines.length === 1 ? `${names} já pagou ${formatBRL(lines[0].paidCents)}` : `${names} já pagaram`;
}

/** What the viewer gives back without having received it, to every guest together. */
export function beyondReceivedOf(lines: readonly RefundLine[]): number {
  return lines.reduce((sum, { beyondReceivedCents }) => sum + beyondReceivedCents, 0);
}

/** Where the money that somebody else received goes. Null when the viewer received all of it. */
export function refundNote(lines: readonly RefundLine[]): string | null {
  const beyondCents = beyondReceivedOf(lines);
  if (beyondCents === 0) return null;
  const receivedCents = lines.reduce((sum, { refundCents }) => sum + refundCents, 0) - beyondCents;
  if (lines.length === 1) {
    return receivedCents === 0
      ? "Não foi você quem recebeu. A devolução vira uma conta no grupo, paga por você."
      : `Você recebeu ${formatBRL(receivedCents)}. Os outros ${formatBRL(beyondCents)} viram uma conta no grupo, paga por você.`;
  }
  return receivedCents === 0
    ? "Não foi você quem recebeu. As devoluções viram uma conta no grupo, paga por você."
    : `Você não recebeu ${formatBRL(beyondCents)} do que vai devolver. Essa parte vira uma conta no grupo, paga por você.`;
}
