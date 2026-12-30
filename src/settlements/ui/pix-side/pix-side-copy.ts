import type { PaymentMode } from "@/settlements/domain/payment-pair";

/** A Pix in the words of the person who sent it or got it. */
export const PIX_SIDE_COPY: Record<PaymentMode, { title: string; link: string }> = {
  pay: { title: "Eu mandei", link: "um Pix para" },
  collect: { title: "Eu recebi", link: "um Pix de" },
};
