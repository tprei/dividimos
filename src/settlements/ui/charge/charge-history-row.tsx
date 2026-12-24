import { motion } from "framer-motion";
import { CheckCircle2, Clock, LockKeyhole } from "lucide-react";
import type { Charge } from "@/settlements/domain/charge";
import { staggerItem } from "@/shared/ui/animations";
import { Money } from "@/shared/ui/money";

function formatRelativeTime(dateStr: string): string {
  const now = Date.now();
  const then = new Date(dateStr).getTime();
  const diffMs = now - then;
  const diffMin = Math.floor(diffMs / 60_000);

  if (diffMin < 1) return "agora";
  if (diffMin < 60) return `${diffMin}min atrás`;

  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h atrás`;

  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return "ontem";
  if (diffDays < 7) return `${diffDays} dias atrás`;

  return new Date(dateStr).toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "short",
  });
}

export function ChargeHistoryRow({ charge, index }: { charge: Charge; index: number }) {
  return (
    <motion.div
      variants={index < 6 ? staggerItem : undefined}
      className="flex items-center gap-3 rounded-xl border bg-card p-3"
    >
      <div
        aria-hidden="true"
        className={`flex size-9 shrink-0 items-center justify-center rounded-full ${
          !charge.locked && charge.status === "received"
            ? "bg-success/10 text-success-text"
            : "bg-muted text-muted-foreground"
        }`}
      >
        {charge.locked ? (
          <LockKeyhole className="size-4.5" />
        ) : charge.status === "received" ? (
          <CheckCircle2 className="size-4.5" />
        ) : (
          <Clock className="size-4.5" />
        )}
      </div>
      <div className="flex-1 min-w-0">
        {charge.locked ? (
          <>
            <p className="text-sm font-semibold">Valor protegido</p>
            <p className="text-sm text-muted-foreground">Este aparelho não tem acesso ao valor.</p>
          </>
        ) : (
          <>
            <Money cents={charge.amountCents} size="sm" />
            {charge.description && (
              <p className="text-xs text-muted-foreground truncate">
                {charge.description}
              </p>
            )}
          </>
        )}
      </div>
      <div className="text-right">
        <span
          className={`text-xs font-semibold ${
            charge.status === "received"
              ? "text-success-text"
              : "text-muted-foreground"
          }`}
        >
          {charge.status === "received" ? "Recebido" : "Pendente"}
        </span>
        <time dateTime={charge.createdAt} className="block text-xs text-muted-foreground">
          {formatRelativeTime(charge.createdAt)}
        </time>
      </div>
    </motion.div>
  );
}
