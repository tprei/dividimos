import { parseServiceFeeBasisPointsText } from "@/shared/kernel/decimal-text";

export function parseServiceFeeInput(text: string) {
  return parseServiceFeeBasisPointsText(text.replace(/[,.]$/, "") || "0");
}
