"use client";

import { useEffect, useEffectEvent } from "react";
import { STRUCTURAL_NOTIFICATION_BODIES } from "@/notifications/domain/notification-copy";
import type { UsePushNotificationsReturn } from "@/notifications/ui/use-push-notifications";
import { opensAppSettings } from "@/shared/device/app-settings";
import { BRAND } from "@/shared/kernel/brand";
import { pushFailureMessage } from "@/shared/kernel/push-failure";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Logo } from "@/shared/ui/logo";
import { OpenAppSettingsButton } from "@/shared/ui/open-app-settings-button";

export interface NotifyPanelProps {
  open: boolean;
  push: UsePushNotificationsReturn;
  onAllowed: () => void;
  onDecline: () => void;
  onClose: () => void;
}

const SAMPLES = [STRUCTURAL_NOTIFICATION_BODIES.groupActivity, STRUCTURAL_NOTIFICATION_BODIES.invite];

export function NotifyPanel({ open, push, onAllowed, onDecline, onClose }: NotifyPanelProps) {
  const blocked = push.permission === "denied";
  const failure = push.error !== null && push.error.code !== "denied" ? push.error : null;
  const allowed = open && push.isSubscribed;
  const reportAllowed = useEffectEvent(onAllowed);

  useEffect(() => {
    if (allowed) reportAllowed();
  }, [allowed]);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      dismissable={!push.isLoading}
    >
      <DialogContent showCloseButton={false} className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{blocked ? "As notificações estão bloqueadas" : "Quer saber na hora?"}</DialogTitle>
          {blocked && (
            <DialogDescription>
              {push.isNative
                ? "Libere as notificações do Dividimos nos ajustes do celular."
                : "Libere as notificações do Dividimos nas configurações do navegador."}
            </DialogDescription>
          )}
        </DialogHeader>
        {!blocked && (
          <>
            <ul aria-hidden="true" className="space-y-2 rounded-panel bg-muted p-3">
              {SAMPLES.map((body) => (
                <li key={body} className="flex items-center gap-3 rounded-panel bg-card px-3 py-2.5">
                  <Logo size="md" showText={false} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="text-sm font-semibold">{BRAND.name}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">agora</span>
                    </span>
                    <span className="block text-sm leading-5">{body}</span>
                  </span>
                </li>
              ))}
            </ul>
            <DialogDescription>Contas novas, pagamentos e mensagens. O valor nunca aparece no aviso.</DialogDescription>
          </>
        )}
        {!blocked && failure && (
          <p role="alert" className="text-sm font-medium text-destructive-text">
            {pushFailureMessage(failure)}
          </p>
        )}
        {blocked ? (
          <div className="flex flex-col gap-2">
            {push.isNative && opensAppSettings() && <OpenAppSettingsButton />}
            <Button variant="secondary" onClick={onClose}>
              Fechar
            </Button>
          </div>
        ) : (
          <div className="flex gap-2">
            <Button variant="outline" className="flex-1" disabled={push.isLoading} onClick={onDecline}>
              Agora não
            </Button>
            {(failure === null || failure.retryable) && (
              <Button
                className="flex-1"
                pending={push.isLoading}
                pendingLabel="Ativando…"
                onClick={() => void (failure === null ? push.subscribe() : push.retry())}
              >
                {failure === null ? "Ativar" : "Tentar de novo"}
              </Button>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
