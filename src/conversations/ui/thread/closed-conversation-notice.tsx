import Link from "next/link";
import { History } from "lucide-react";
import { buttonVariants } from "@/shared/ui/button-variants";

export function ClosedConversationNotice() {
  return (
    <div className="mx-4 mt-3 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-muted px-3 py-2">
      <div className="flex min-w-0 flex-[1_1_12rem] items-start gap-3">
        <History className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div className="min-w-0">
          <h2 className="text-base font-semibold">Convite recusado</h2>
          <p className="text-sm text-muted-foreground">O histórico é somente para leitura.</p>
        </div>
      </div>
      <Link
        href="/app/settings"
        className={buttonVariants({
          variant: "ghost",
          size: "sm",
          className: "ml-auto min-h-11 underline underline-offset-4",
        })}
      >
        Fazer backup
      </Link>
    </div>
  );
}
