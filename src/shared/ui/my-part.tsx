import { Money } from "@/shared/ui/money";

interface MyPartProps {
  shareCents: number;
  paidCents: number;
  /** The size of the line it sits on. */
  size?: "xs" | "sm";
}

/** What a bill did to the viewer: green when they paid for others, pink when someone else paid for them. */
export function MyPart({ shareCents, paidCents, size = "xs" }: MyPartProps) {
  const lent = paidCents - shareCents;
  const className = size === "xs" ? "text-xs" : "text-sm";
  if (lent > 0)
    return (
      <>
        você adiantou <Money cents={lent} tone="positive" className={className} />
      </>
    );
  if (shareCents === 0) return <>você não entrou</>;
  return (
    <>
      sua parte <Money cents={shareCents} tone={lent === 0 ? "neutral" : "negative"} className={className} />
    </>
  );
}
