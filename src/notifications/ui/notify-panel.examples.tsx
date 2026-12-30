import { NotifyPanel } from "@/notifications/ui/notify-panel";
import type { UsePushNotificationsReturn } from "@/notifications/ui/use-push-notifications";
import { PushFailure } from "@/shared/kernel/push-failure";
import type { ExampleSet } from "@/shared/ui/example";

const noop = () => undefined;

const NOT_ASKED: UsePushNotificationsReturn = {
  permission: "default",
  isSubscribed: false,
  isLoading: false,
  isInitializing: false,
  isNative: false,
  error: null,
  retry: async () => undefined,
  subscribe: async () => undefined,
  unsubscribe: async () => undefined,
};

function panel(push: Partial<UsePushNotificationsReturn>) {
  return <NotifyPanel open push={{ ...NOT_ASKED, ...push }} onAllowed={noop} onDecline={noop} onClose={noop} />;
}

export const notifyPanelExamples: ExampleSet = {
  slug: "notify-panel",
  name: "NotifyPanel",
  group: "shared",
  source: "src/notifications/ui/notify-panel.tsx",
  useWhen:
    "Use it before the phone's own permission question, to show what the notifications look like and what they are for.",
  examples: [
    { id: "ask", title: "Before the phone asks", frame: "screen", render: () => panel({}) },
    {
      id: "failed",
      title: "Could not turn on",
      frame: "screen",
      render: () => panel({ error: new PushFailure("server") }),
    },
    { id: "blocked", title: "Blocked by the person", frame: "screen", render: () => panel({ permission: "denied" }) },
  ],
};
