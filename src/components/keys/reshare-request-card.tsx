"use client";

import { motion, useReducedMotion } from "framer-motion";
import { Check, Loader2, ShieldAlert } from "lucide-react";
import { useCallback, useRef } from "react";
import { UserAvatar } from "@/components/shared/user-avatar";
import { Button } from "@/components/ui/button";
import { haptics } from "@/hooks/use-haptics";
import { fade, popIn } from "@/lib/animations";

export type ReshareRequestState = "idle" | "busy" | "done" | "error";

export interface ReshareRequestCardProps {
  user: { id: string; name: string; avatarUrl: string | null };
  securityCodeChanged: boolean;
  state: ReshareRequestState;
  onRelease: () => void;
  onShowSecurityCode?: () => void;
}

export function ReshareRequestCard({
  user,
  securityCodeChanged,
  state,
  onRelease,
  onShowSecurityCode,
}: ReshareRequestCardProps): React.JSX.Element {
  const reducedMotion = useReducedMotion();
  const entrance = reducedMotion ? fade : popIn;
  const busy = state === "busy";
  const restoreReleaseFocus = useRef(false);
  const trackReleaseFocus = useCallback((button: HTMLElement | null) => {
    if (!button) return;
    return () => {
      restoreReleaseFocus.current = button.ownerDocument.activeElement === button;
    };
  }, []);
  const focusReleaseStatus = useCallback((status: HTMLSpanElement | null) => {
    if (!status || !restoreReleaseFocus.current) return;
    restoreReleaseFocus.current = false;
    status.focus({ preventScroll: true });
  }, []);
  const release = () => {
    haptics.tap();
    onRelease();
  };

  return (
    <div className="rounded-2xl border bg-card p-3" aria-busy={busy}>
      <div className="flex items-center gap-3">
        <UserAvatar id={user.id} name={user.name} avatarUrl={user.avatarUrl} size="md" />
        <div className="min-w-0 flex-1">
          <p className="text-sm leading-5 break-words">
            <span className="font-semibold">{user.name}</span> precisa voltar a ver as contas
          </p>
          {state === "error" ? (
            <p role="alert" className="text-xs leading-4 text-destructive-text">Não deu pra liberar agora.</p>
          ) : state !== "done" ? (
            <p className="text-xs leading-4 text-muted-foreground">Precisa de alguém do grupo pra ver as contas.</p>
          ) : null}
        </div>
        {state === "done" ? (
          <motion.span
            ref={focusReleaseStatus}
            role="status"
            tabIndex={-1}
            variants={entrance}
            initial="hidden"
            animate="visible"
            className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg px-1 text-sm font-semibold text-success-text outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Check aria-hidden="true" className="size-4" strokeWidth={2.5} />
            Liberado
          </motion.span>
        ) : (
          <Button
            ref={trackReleaseFocus}
            type="button"
            variant={state === "error" ? "outline" : "default"}
            className="h-11 min-w-24 px-4 aria-disabled:pointer-events-none aria-disabled:bg-muted aria-disabled:text-muted-foreground"
            disabled={busy}
            focusableWhenDisabled
            aria-busy={busy}
            onClick={release}
            aria-label={busy ? `Liberando contas para ${user.name}` : state === "error" ? `Tentar de novo liberar contas para ${user.name}` : `Liberar contas para ${user.name}`}
          >
            {busy && <Loader2 aria-hidden="true" className="motion-safe:animate-spin" />}
            {busy ? "Liberando…" : state === "error" ? "Tentar de novo" : "Liberar"}
          </Button>
        )}
      </div>
      {securityCodeChanged && (
        <div className="mt-2.5 flex items-center gap-2 border-t pt-2.5 text-xs text-warning-text">
          <ShieldAlert aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="min-w-0 flex-1 font-medium">O código de segurança mudou</span>
          {onShowSecurityCode && (
            <Button
              type="button"
              variant="link"
              className="h-11 min-w-11 px-0 text-xs"
              aria-label={`Ver código de segurança de ${user.name}`}
              onClick={onShowSecurityCode}
            >
              Ver código
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
