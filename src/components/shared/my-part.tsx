import { Money } from "@/components/shared/money";

/** What a bill did to the viewer: green when they paid for others, pink when someone else paid for them. */
export function MyPart({ shareCents, paidCents }: { shareCents: number; paidCents: number }) {
  const lent = paidCents - shareCents;
  if (lent > 0) return <>você adiantou <Money cents={lent} tone="positive" className="text-xs" /></>;
  if (shareCents === 0) return <>você não entrou</>;
  return <>sua parte <Money cents={shareCents} tone={lent === 0 ? "neutral" : "negative"} className="text-xs" /></>;
}
