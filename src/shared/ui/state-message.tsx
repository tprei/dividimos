import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/shared/ui/cn";
import { Miniature, type MiniatureKind } from "@/shared/ui/miniature";

export function MessageIcon({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <span aria-hidden="true" className="flex size-14 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
      <Icon className="size-6" />
    </span>
  );
}

export function MessageMiniature({ kind }: { kind: MiniatureKind }) {
  return <Miniature kind={kind} className="[--size:9rem] compact:[--size:6rem]" />;
}

export interface StateMessageProps {
  art: ReactNode;
  title: string;
  message?: string;
  /** Announces the message when it takes the place of what the person was waiting for. */
  alert?: boolean;
  /** 1 when this is all the page has. */
  level?: 1 | 2;
  /** The one thing to do next. */
  children?: ReactNode;
  className?: string;
}

/** What an empty, missing or failed screen says, and the one button that gets the person out of it. */
export function StateMessage({ art, title, message, alert = false, level = 2, children, className }: StateMessageProps) {
  const Heading = level === 1 ? "h1" : "h2";
  return (
    <div className={cn("mx-auto flex w-full max-w-sm flex-col items-center px-4 py-10 text-center compact:py-6", className)}>
      {art}
      <Heading className="mt-3 max-w-full text-base font-bold text-balance wrap-anywhere">{title}</Heading>
      {message && (
        <p role={alert ? "alert" : undefined} className="mt-1 max-w-72 text-sm text-pretty text-muted-foreground wrap-anywhere">
          {message}
        </p>
      )}
      {children && <div className="mt-5 flex max-w-full flex-col items-center gap-2">{children}</div>}
    </div>
  );
}
