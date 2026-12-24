import { motion } from "framer-motion";
import { popIn } from "@/shared/ui/animations";
import { Bell, BellOff } from "lucide-react";
import { useState } from "react";
import { haptics } from "@/shared/device/haptics";
import { Button } from "@/shared/ui/button";
import { Switch } from "@/shared/ui/switch";
import { pushFailureMessage } from "@/shared/kernel/push-failure";
import { WebPushPreviewSetting } from "@/account/ui/settings/web-push-preview-setting";
import type { UsePushNotificationsReturn } from "@/notifications/ui/use-push-notifications";
import type { WebPushPreviewControl } from "@/notifications/ui/use-web-push-preview";

interface NotificationPushSectionProps {
  push: UsePushNotificationsReturn;
  preview: WebPushPreviewControl;
}

export function NotificationPushSection({ push, preview }: NotificationPushSectionProps) {
  const {
    permission,
    isSubscribed,
    isLoading: pushLoading,
    subscribe,
    unsubscribe,
    error: pushError,
    retry,
  } = push;
  const [pushRetrying, setPushRetrying] = useState(false);

  async function retryPush() {
    setPushRetrying(true);
    try {
      await retry();
    } finally {
      setPushRetrying(false);
    }
  }

  return (
    <motion.div
      variants={popIn} initial="hidden" animate="visible"
      className="mt-6"
    >
      <h2 className="mb-3 text-lg font-bold">
        Notificações
      </h2>

      <div className="rounded-2xl border bg-card p-4">
        <div className="flex items-center gap-3">
          <div
            className={`flex size-10 shrink-0 items-center justify-center rounded-xl ${
              isSubscribed
                ? "bg-primary/10 text-primary-text"
                : "bg-muted text-muted-foreground"
            }`}
          >
            {isSubscribed ? (
              <Bell className="h-5 w-5" />
            ) : (
              <BellOff className="h-5 w-5" />
            )}
          </div>
          <div className="flex-1">
            <p className="text-base font-semibold">
              Notificações push
            </p>
            <p className="text-sm text-muted-foreground">
              {permission === "denied"
                ? "Permita notificações nas configurações do navegador."
                : pushLoading ? "Atualizando..." : "Alertas de contas e pagamentos"}
            </p>
          </div>
          <Switch aria-label="Notificações push" checked={isSubscribed} disabled={pushLoading || preview.isLoading || permission === "denied"} onCheckedChange={(enabled) => {
            haptics.selectionChanged();
            if (enabled) void subscribe(); else void unsubscribe();
          }} />
        </div>

        {(pushError !== null || pushRetrying) && (
          <p role="alert" className="mt-4 text-sm text-destructive-text">
            {pushError !== null && pushFailureMessage(pushError)}
            {(pushRetrying || pushError?.retryable) && (
              <Button variant="ghost" pending={pushRetrying} pendingLabel="Tentando novamente…" onClick={() => void retryPush()}>Tentar novamente</Button>
            )}
          </p>
        )}

        {isSubscribed && preview.available && (
          <WebPushPreviewSetting
            enabled={preview.enabled}
            disabled={pushLoading}
            isLoading={preview.isLoading}
            error={preview.error}
            onCheckedChange={(enabled) => void preview.setEnabled(enabled)}
          />
        )}
      </div>
    </motion.div>
  );
}
