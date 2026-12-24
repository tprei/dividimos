"use client";

import { Bell, Smartphone } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import toast from "react-hot-toast";
import { NotifyPanel } from "@/notifications/ui/notify-panel";
import { isPushUnasked, usePushNotifications } from "@/notifications/ui/use-push-notifications";
import {
  closePrompt,
  decodeClosedPrompts,
  readClosedPromptsText,
  watchClosedPrompts,
} from "@/shared/device/closed-prompts";
import { useInstall } from "@/shared/device/install";
import { InstallGuide } from "@/shared/ui/install-guide";
import { nextPrompt } from "@/shell/domain/prompts";
import { NudgeRow } from "@/shell/ui/home/nudge-row";

export interface PromptRowProps {
  debtorName?: string;
  className?: string;
}

export function PromptRow({ debtorName, className }: PromptRowProps) {
  const push = usePushNotifications();
  const install = useInstall();
  const closedText = useSyncExternalStore(watchClosedPrompts, readClosedPromptsText, () => null);
  const [openedAt] = useState(() => Date.now());
  const [asking, setAsking] = useState(false);
  const askable = !push.isSubscribed && (
    (push.permission === "default" && (!push.isInitializing || isPushUnasked()))
    || (push.permission === "granted" && !push.isInitializing)
  );
  const kind = nextPrompt(
    { notify: askable, install: install.browser !== null && !asking },
    decodeClosedPrompts(closedText),
    openedAt,
  );

  const answer = () => {
    setAsking(false);
    closePrompt("notify");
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
              onDismiss={() => closePrompt("notify")}
            />
          ) : (
            <NudgeRow
              icon={<Smartphone />}
              title="Abra o Dividimos direto da tela inicial"
              action="Instalar"
              onAction={() => void install.start()}
              onDismiss={() => closePrompt("install")}
            />
          )}
        </div>
      )}
      <NotifyPanel
        open={asking}
        push={push}
        onAllowed={() => {
          answer();
          toast.success("Notificações ativadas");
        }}
        onDecline={answer}
        onClose={push.permission === "denied" ? answer : () => setAsking(false)}
      />
      {install.browser !== null && (
        <InstallGuide browser={install.browser} open={install.guideOpen} onOpenChange={install.setGuideOpen} />
      )}
    </>
  );
}
