import Link from "next/link";
import { cn } from "@/shared/ui/cn";
import { Logo } from "@/shared/ui/logo";

export interface BrandAboutProps {
  align?: "start" | "center";
  className?: string;
}

/** The logo and what the app does, for someone who may never have heard of it. */
export function BrandAbout({ align = "start", className }: BrandAboutProps) {
  return (
    <div className={cn("flex flex-col", align === "center" ? "items-center text-center" : "items-start", className)}>
      <Link
        href="/"
        aria-label="Dividimos, página inicial"
        className="inline-flex min-h-11 items-center rounded-control outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <Logo size="sm" />
      </Link>
      <p className="text-sm text-pretty text-muted-foreground">Racha a conta e cada um paga sua parte no Pix.</p>
    </div>
  );
}
