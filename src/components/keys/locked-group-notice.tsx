import { Lock } from "lucide-react";

export interface LockedGroupNoticeProps {
  variant?: "full" | "row";
}

export const LOCKED_GROUP_TITLE = "Acesso pendente";

export function LockedGroupNotice({ variant = "full" }: LockedGroupNoticeProps): React.JSX.Element {
  if (variant === "row") {
    return (
      <span className="flex items-center gap-1 text-xs leading-5 font-semibold whitespace-nowrap text-muted-foreground">
        <Lock aria-hidden="true" className="size-3 shrink-0" />
        {LOCKED_GROUP_TITLE}
      </span>
    );
  }

  return (
    <div className="flex flex-col items-center px-6 py-10 text-center">
      <div className="flex size-12 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
        <Lock aria-hidden="true" className="size-6" />
      </div>
      <h3 className="mt-3 text-base font-semibold text-balance">{LOCKED_GROUP_TITLE}</h3>
      <p className="mt-1 max-w-72 text-sm leading-relaxed text-muted-foreground">
        Neste aparelho, as contas e mensagens só aparecem depois que alguém do grupo liberar seu acesso.
      </p>
    </div>
  );
}
