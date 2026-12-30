"use client";

import { Bell } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import toast from "react-hot-toast";
import { NotifyPanel } from "@/notifications/ui/notify-panel";
import { isPushUnasked, usePushNotifications } from "@/notifications/ui/use-push-notifications";
import {
  acceptNotifyPrompt,
  closeNotifyPrompt,
  decodeClosedPrompts,
  readClosedPromptsText,
  watchClosedPrompts,
} from "@/shared/device/closed-prompts";
import { notificationQuiet } from "@/shell/domain/prompts";
import { NudgeRow } from "@/shell/ui/home/nudge-row";
import { useAppStore } from "@/store/app-store";

export interface PromptRowProps {
  debtorName?: string;
  className?: string;
}

export function PromptRow({ debtorName, className }: PromptRowProps) {
  const push = usePushNotifications();
  const accountId = useAppStore((s) => s.me?.id ?? null);
  const closedText = useSyncExternalStore(watchClosedPrompts, readClosedPromptsText, () => null);
  const [openedAt] = useState(() => Date.now());
  const [asking, setAsking] = useState(false);
  const askable =
    !push.isSubscribed &&
    push.error === null &&
    ((push.permission === "default" && (!push.isInitializing || isPushUnasked())) ||
      (push.permission === "granted" && !push.isInitializing));
  const mayBeSubscribed = push.isSubscribed || push.isInitializing || push.error !== null;
  const show =
    accountId !== null &&
    askable &&
    !notificationQuiet(decodeClosedPrompts(closedText, accountId, mayBeSubscribed), openedAt);

  const dismiss = () => {
    if (accountId !== null) closeNotifyPrompt(accountId);
  };
  const decline = () => {
    setAsking(false);
    dismiss();
  };

  return (
    <>
      {show && (
        <div className={className}>
          <NudgeRow
            icon={<Bell />}
            title={debtorName ? `Saiba na hora quando ${debtorName} pagar` : "Saiba na hora quando entrar conta nova"}
            action="Me avise"
            onAction={() => setAsking(true)}
            onDismiss={dismiss}
          />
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
    </>
  );
}
