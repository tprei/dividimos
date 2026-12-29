import { Money } from "@/shared/ui/money";

export function OwnPriceText({ cents }: { cents: number }) {
  return (
    <span className="whitespace-nowrap">
      você <Money cents={cents} size="sm" className="font-bold text-foreground" />
    </span>
  );
}
