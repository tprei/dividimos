import { MessageCircle, Split } from "lucide-react";
import type { StartingAction } from "@/expenses/ui/wizard/use-start-expense-with-person";
import { haptics } from "@/shared/device/haptics";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/ui/cn";

export interface PersonActionsProps {
  layout: "pair" | "lead";
  starting: StartingAction | null;
  onSplit: () => void;
  onMessage: () => void;
  className?: string;
}

export function PersonActions({ layout, starting, onSplit, onMessage, className }: PersonActionsProps) {
  const lead = layout === "lead";
  const act = (action: () => void) => () => {
    haptics.tap();
    action();
  };
  return (
    <div className={cn("grid gap-2", lead ? "grid-cols-1" : "grid-cols-2 large-text:grid-cols-1", className)}>
      <Button
        size="lg"
        variant={lead ? "default" : "outline"}
        className={cn("h-13", !lead && "bg-card px-2")}
        disabled={starting !== null}
        pending={starting === "bill"}
        pendingLabel={lead ? "Abrindo conta…" : "Abrindo…"}
        onClick={act(onSplit)}
      >
        <Split className="size-5" aria-hidden="true" />
        {lead ? "Dividir uma conta" : "Dividir"}
      </Button>
      <Button
        size="lg"
        variant="outline"
        className={cn("h-13 bg-card", !lead && "px-2")}
        disabled={starting !== null}
        pending={starting === "conversation"}
        pendingLabel={lead ? "Abrindo conversa…" : "Abrindo…"}
        onClick={act(onMessage)}
      >
        <MessageCircle className="size-5" aria-hidden="true" />
        {lead ? "Mandar mensagem" : "Mensagem"}
      </Button>
    </div>
  );
}
