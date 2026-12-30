import Image from "next/image";
import type { Bank } from "@/settlements/domain/bank";
import { cn } from "@/shared/ui/cn";

const sizes = {
  sm: { box: "size-7 rounded-control after:rounded-control", px: 28 },
  md: { box: "size-12 rounded-panel after:rounded-panel", px: 48 },
};

interface BankIconProps {
  bank: Bank;
  size: keyof typeof sizes;
  className?: string;
}

/** The bank's own app icon, always beside its name and only where a tap opens that bank. */
export function BankIcon({ bank, size, className }: BankIconProps) {
  const { box, px } = sizes[size];
  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative flex shrink-0 overflow-hidden bg-muted after:absolute after:inset-0 after:inset-ring after:inset-ring-foreground/15",
        box,
        className,
      )}
    >
      <Image src={`/images/banks/${bank.id}.webp`} alt="" width={px} height={px} unoptimized className="size-full" />
    </span>
  );
}
