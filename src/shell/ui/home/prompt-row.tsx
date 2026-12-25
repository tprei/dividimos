"use client";

import { Bell, Smartphone } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import toast from "react-hot-toast";
import { NotifyPanel } from "@/notifications/ui/notify-panel";
import { isPushUnasked, usePushNotifications } from "@/notifications/ui/use-push-notifications";
import {
  acceptNotifyPrompt,
  closeInstallPrompt,
  closeNotifyPrompt,
  decodeClosedPrompts,
  readClosedPromptsText,
  watchClosedPrompts,
} from "@/shared/device/closed-prompts";
import { useInstall } from "@/shared/device/install";
import { InstallGuide } from "@/shared/ui/install-guide";
import { nextPrompt } from "@/shell/domain/prompts";
import { NudgeRow } from "@/shell/ui/home/nudge-row";
import { useAppStore } from "@/store/app-store";

export interface PromptRowProps {
  debtorName?: string;
  className?: string;
}

export function PromptRow({ debtorName, className }: PromptRowProps) {
  const push = usePushNotifications();
  const install = useInstall();
  const accountId = useAppStore((s) => s.me?.id ?? null);
  const closedText = useSyncExternalStore(watchClosedPrompts, readClosedPromptsText, () => null);
  const [openedAt] = useState(() => Date.now());
  const [asking, setAsking] = useState(false);
  const askable = !push.isSubscribed && push.error === null && (
    (push.permission === "default" && (!push.isInitializing || isPushUnasked()))
    || (push.permission === "granted" && !push.isInitializing)
  );
  const mayBeSubscribed = push.isSubscribed || push.isInitializing || push.error !== null;
  const kind = accountId === null ? null : nextPrompt(
    { notify: askable, install: install.browser !== null && !asking },
    decodeClosedPrompts(closedText, accountId, mayBeSubscribed),
    openedAt,
  );

  const dismiss = () => {
    if (accountId !== null) closeNotifyPrompt(accountId);
  };
  const decline = () => {
    setAsking(false);
    dismiss();
  };
  const installFromRow = async () => {
    if (await install.start() === "refused") closeInstallPrompt();
  };

  return (
    <>
      {kind !== null && (
        <div className={className}>
          {kind === "notify" ? (
            <NudgeRow
              icon={<Bell />}
              title={debtorName ? `Saiba na hora quando ${debtorName} pagar` : "Saiba na hora quando entrar conta nova"}
              action="Me avise"
              onAction={() => setAsking(true)}
              onDismiss={dismiss}
            />
          ) : (
            <NudgeRow
              icon={<Smartphone />}
              title="Abra o Dividimos direto da tela inicial"
              action="Instalar"
              onAction={() => void installFromRow()}
              onDismiss={closeInstallPrompt}
            />
          )}
        </div>
      )}
      <NotifyPanel
        open={asking}
        push={push}
        onAllowed={() => {
          setAsking(false);
          if (accountId !== null) acceptNotifyPrompt(accountId);
          toast.success("Notificações ativadas");
        }}
        onDecline={decline}
        onClose={push.permission === "denied" ? decline : () => setAsking(false)}
      />
      {install.browser !== null && (
        <InstallGuide browser={install.browser} open={install.guideOpen} onOpenChange={install.setGuideOpen} />
      )}
    </>
  );
}
