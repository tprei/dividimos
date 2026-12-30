import { X } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/shared/ui/button";
import { IconButton } from "@/shared/ui/icon-button";

export interface NudgeRowProps {
  /** A plain icon, or the face of the person it is about. */
  icon: ReactNode;
  /** One short sentence or question about something that just happened. */
  title: ReactNode;
  action: string;
  onAction: () => void;
  onDismiss: () => void;
  busy?: boolean;
  /** Said by the button while what was asked for is on its way. */
  pendingLabel?: string;
}

/** One quiet row that asks for a single thing and can be sent away. */
export function NudgeRow({ icon, title, action, onAction, onDismiss, busy = false, pendingLabel }: NudgeRowProps) {
  return (
    <div className="flex min-h-14 items-center gap-3 large-text:max-[440px]:flex-wrap rounded-2xl border border-border bg-card py-1.5 pr-1 pl-3">
      <span
        aria-hidden="true"
        className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary-text max-[359px]:hidden [&>svg]:size-5"
      >
        {icon}
      </span>
      <p className="min-w-0 flex-1 text-sm leading-5 font-semibold text-pretty large-text:max-[440px]:basis-2/3">
        {title}
      </p>
      <Button
        className="px-3 large-text:max-[440px]:ml-auto"
        onClick={onAction}
        disabled={busy}
        pending={pendingLabel !== undefined}
        pendingLabel={pendingLabel}
      >
        {action}
      </Button>
      <IconButton aria-label="Agora não" onClick={onDismiss} className="-ml-2 rounded-full text-muted-foreground">
        <X aria-hidden="true" className="size-4" />
      </IconButton>
    </div>
  );
}
