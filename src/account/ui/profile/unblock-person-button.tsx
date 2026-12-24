import { Ban } from "lucide-react";
import type { UserBlock } from "@/account/ui/profile/use-user-block";
import { Button } from "@/shared/ui/button";

export function UnblockPersonButton({ block }: { block: UserBlock }) {
  return (
    <Button
      size="lg"
      variant="outline"
      className="h-13 w-full bg-card"
      onClick={(event) => block.ask(event.currentTarget)}
    >
      <Ban className="size-5" aria-hidden="true" />
      Desbloquear pessoa
    </Button>
  );
}
