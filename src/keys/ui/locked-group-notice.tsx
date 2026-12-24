import { Lock, Share2 } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { haptics } from "@/shared/device/haptics";

export interface LockedGroupNoticeProps {
  variant?: "full" | "row";
  personName?: string;
  onAsk?: () => void;
}

export const LOCKED_GROUP_TITLE = "Acesso pendente";

export function LockedGroupNotice({ variant = "full", personName, onAsk }: LockedGroupNoticeProps): React.JSX.Element {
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
      <h2 className="mt-4 text-lg leading-6 font-bold text-balance">{LOCKED_GROUP_TITLE}</h2>
      <p className="mt-2 max-w-76 text-base leading-6 text-pretty text-muted-foreground">
        Por segurança, este aparelho ainda não tem acesso. Peça pra {personName ?? "alguém do grupo"} abrir o Dividimos.
      </p>
      {onAsk && (
        <Button
          type="button"
          variant="outline"
          className="mt-6"
          onClick={() => {
            haptics.tap();
            onAsk();
          }}
        >
          <Share2 aria-hidden="true" />
          Pedir acesso
        </Button>
      )}
    </div>
  );
}
