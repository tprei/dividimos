import { cn } from "@/shared/ui/cn";

interface ComparisonCodeProps {
  /** Digit groups separated by spaces, as the e2ee layer formats them: "482 913". */
  code: string;
  /** `lg` for the 6-digit approval code, `md` for the 12-digit security code. */
  size: "md" | "lg";
  className?: string;
}

/**
 * Digits two people read side by side on two screens. Monospace and tabular so
 * the groups line up between devices; screen readers get the digits one by one,
 * which is how people compare them aloud.
 */
export function ComparisonCode({ code, size, className }: ComparisonCodeProps): React.JSX.Element {
  const groups = code.trim().split(/\s+/);
  return (
    <p
      className={cn(
        "flex flex-wrap justify-center gap-x-3 gap-y-1 font-mono font-bold tabular-nums tracking-wider text-foreground",
        size === "lg" ? "text-4xl leading-11" : "text-2xl leading-9",
        className,
      )}
    >
      <span className="sr-only">{groups.map((group) => group.split("").join(" ")).join(", ")}</span>
      {groups.map((group, index) => (
        <span key={`${index}-${group}`} aria-hidden="true">
          {group}
        </span>
      ))}
    </p>
  );
}
