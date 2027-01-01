import { namesInLine } from "@/people/domain/display-name";
import type { GuestRefund } from "@/settlements/domain/guest-refund";
import { formatBRL } from "@/shared/kernel/cents";

/** What one guest paid, and who gives part of it back. */
export interface RefundLine {
  guestId: string;
  name: string;
  /** Everything they paid in the group, to anybody. */
  paidCents: number;
  returns: { receiverId: string; label: string; cents: number; mine: boolean }[];
}

export function refundLinesOf(
  refunds: readonly GuestRefund[],
  viewerId: string,
  nameOf: (personId: string) => string,
): RefundLine[] {
  return refunds.map(({ guestId, paidCents, returns }) => ({
    guestId,
    name: nameOf(guestId),
    paidCents,
    returns: returns.map(({ receiverId, cents }) => {
      const mine = receiverId === viewerId;
      return { receiverId, label: mine ? "Você devolve" : `${nameOf(receiverId)} devolve`, cents, mine };
    }),
  }));
}

export const TOO_MANY_PAYMENTS = "São pagamentos demais pra corrigir de uma vez. Desfaça alguns deles antes.";

export function hasOwnReturn(lines: readonly RefundLine[]): boolean {
  return lines.some(({ returns }) => returns.some(({ mine }) => mine));
}

export function correctionTitle(lines: readonly RefundLine[]): string {
  const names = namesInLine(lines.map(({ name }) => name));
  return lines.length === 1 ? `${names} já pagou ${formatBRL(lines[0].paidCents)}` : `${names} já pagaram`;
}
