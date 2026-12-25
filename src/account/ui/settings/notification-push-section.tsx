"use client";

import { Bell, Smartphone } from "lucide-react";
import { useState } from "react";
import { WebPushPreviewSetting } from "@/account/ui/settings/web-push-preview-setting";
import { NotifyPanel } from "@/notifications/ui/notify-panel";
import type { UsePushNotificationsReturn } from "@/notifications/ui/use-push-notifications";
import type { WebPushPreviewControl } from "@/notifications/ui/use-web-push-preview";
import { opensAppSettings } from "@/shared/device/app-settings";
import { closeNotifyPrompt } from "@/shared/device/closed-prompts";
import { useInstall } from "@/shared/device/install";
import { pushFailureMessage } from "@/shared/kernel/push-failure";
import { Button } from "@/shared/ui/button";
import { InstallGuide } from "@/shared/ui/install-guide";
import { OpenAppSettingsButton } from "@/shared/ui/open-app-settings-button";
import { SectionCard } from "@/shared/ui/section-card";
import { SettingRow, SettingSwitch } from "@/shared/ui/setting-row";
import { useAppStore } from "@/store/app-store";

interface NotificationPushSectionProps {
  push: UsePushNotificationsReturn;
  preview: WebPushPreviewControl;
}

function pushDetail({ permission, isLoading, isNative }: UsePushNotificationsReturn): string {
  if (permission === "denied") {
    return isNative
      ? "Libere as notificações do Dividimos nos ajustes do celular."
      : "Permita notificações nas configurações do navegador.";
  }
  return isLoading ? "Atualizando…" : "Contas novas, pagamentos e mensagens";
}

export function NotificationPushSection({ push, preview }: NotificationPushSectionProps) {
  const { permission, isSubscribed, isLoading, isNative, subscribe, unsubscribe, error, retry } = push;
  const [retrying, setRetrying] = useState(false);
  const [asking, setAsking] = useState(false);
  const install = useInstall();
  const accountId = useAppStore((s) => s.me?.id ?? null);
  const unsupported = permission === "unsupported";
  const failure = asking || error?.code === "denied" ? null : error;

  async function retryPush() {
    setRetrying(true);
    try {
      await retry();
    } finally {
      setRetrying(false);
    }
  }

  return (
    <>
      {(!unsupported || install.browser === null) && (
        <SectionCard>
          {unsupported ? (
            <p className="flex min-h-14 items-center px-4 py-3 text-sm leading-5 text-muted-foreground">
              Este navegador não recebe notificações.
            </p>
          ) : (
            <SettingSwitch
              icon={Bell}
              title="Receber neste aparelho"
              detail={pushDetail(push)}
              checked={isSubscribed}
              disabled={isLoading || preview.isLoading || permission === "denied"}
              onCheckedChange={(enabled) => {
                if (!enabled) {
                  if (accountId !== null) closeNotifyPrompt(accountId);
                  void unsubscribe();
                } else if (permission === "default") setAsking(true);
                else void subscribe();
              }}
              problem={(failure !== null || retrying) && (
                <>
                  {failure !== null && pushFailureMessage(failure)}
                  {(retrying || failure?.retryable) && (
                    <Button variant="ghost" className="-ml-4" pending={retrying} pendingLabel="Tentando novamente…" onClick={() => void retryPush()}>
                      Tentar novamente
                    </Button>
                  )}
                </>
              )}
            />
          )}
          {isSubscribed && preview.available && (
            <WebPushPreviewSetting
              enabled={preview.enabled}
              disabled={isLoading}
              isLoading={preview.isLoading}
              error={preview.error}
              onCheckedChange={(enabled) => void preview.setEnabled(enabled)}
            />
          )}
        </SectionCard>
      )}
      {permission === "denied" && isNative && opensAppSettings() && <OpenAppSettingsButton className="mt-3" />}
      {install.browser !== null && (
        <SectionCard className={unsupported ? undefined : "mt-3"}>
          <SettingRow
            icon={Smartphone}
            title="Pôr na tela de início"
            detail={unsupported ? "No iPhone, as notificações só chegam por lá." : "Abre direto, em tela cheia."}
            onClick={() => void install.start()}
          />
        </SectionCard>
      )}
      {install.browser !== null && (
        <InstallGuide browser={install.browser} open={install.guideOpen} onOpenChange={install.setGuideOpen} />
      )}
      <NotifyPanel
        open={asking}
        push={push}
        onAllowed={() => setAsking(false)}
        onDecline={() => setAsking(false)}
        onClose={() => setAsking(false)}
      />
    </>
  );
}
