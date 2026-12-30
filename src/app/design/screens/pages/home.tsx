import { AccountDeletionPending } from "@/account/ui/settings/account-deletion-pending";
import AppHome from "@/app/app/page";
import { UnsupportedDeviceScreen } from "@/keys/ui/unlock/unsupported-device-screen";
import { closeInstallPrompt } from "@/shared/device/closed-prompts";
import { groupsState } from "../sample/groups";
import { openOnPhone } from "../sample/phones";
import type { Screens } from "../screen";

const path = "/app";
const nothing = () => undefined;

export const screens: Screens = {
  filled: { path, shell: "app", render: () => <AppHome /> },
  empty: { path, shell: "app", state: groupsState(), render: () => <AppHome /> },
  loading: { path, shell: "opening" },
  "install-hint": {
    path,
    shell: "app",
    state: { ownPix: { kind: "ready", type: "email", hint: "m•••••@example.com" } },
    prepare: () => openOnPhone("iphone"),
    render: () => <AppHome />,
  },
  "install-dismissed": {
    path,
    shell: "app",
    state: { ownPix: { kind: "ready", type: "email", hint: "m•••••@example.com" } },
    prepare: () => {
      openOnPhone("android");
      closeInstallPrompt();
    },
    render: () => <AppHome />,
  },
  "install-first-visit": {
    path,
    shell: "app",
    state: groupsState(),
    prepare: () => openOnPhone("iphone"),
    render: () => <AppHome />,
  },
  "old-browser": {
    path,
    shell: "none",
    render: () => <UnsupportedDeviceScreen platform="web" failures={[]} retrying={false} onRetry={nothing} />,
  },
  "deletion-pending": {
    path,
    shell: "none",
    render: () => <AccountDeletionPending busy={false} error={null} onRetry={nothing} />,
  },
};
