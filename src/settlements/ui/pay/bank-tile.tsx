import type { Bank } from "@/settlements/domain/bank";
import { cn } from "@/shared/ui/cn";
import styles from "./bank-tile.module.css";

const sizeClasses = {
  sm: { box: "size-7 rounded-control", mark: "text-sm", longMark: "text-2xs" },
  md: { box: "size-12 rounded-panel", mark: "text-lg", longMark: "text-sm" },
};

interface BankTileProps {
  bank: Bank;
  size: keyof typeof sizeClasses;
  className?: string;
}

/** Our own drawing, always beside the bank's name. The app has no permission to show the banks' logos. */
export function BankTile({ bank: { id, mark }, size, className }: BankTileProps) {
  const { box, mark: short, longMark } = sizeClasses[size];
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex shrink-0 items-center justify-center bg-(--bank) font-extrabold text-(--bank-ink) inset-ring inset-ring-foreground/15 dark:inset-ring-foreground/25",
        styles[id],
        box,
        mark.length > 2 ? longMark : short,
        className,
      )}
    >
      {mark}
    </span>
  );
}
