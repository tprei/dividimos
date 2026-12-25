import { AccountDeletionPending } from "@/account/ui/settings/account-deletion-pending";
import AppHome from "@/app/app/page";
import { UnsupportedDeviceScreen } from "@/keys/ui/unlock/unsupported-device-screen";
import { groupsState } from "../sample/groups";
import type { Screens } from "../screen";

const path = "/app";
const nothing = () => undefined;

export const screens: Screens = {
  filled: { path, shell: "app", render: () => <AppHome /> },
  empty: { path, shell: "app", state: groupsState(), render: () => <AppHome /> },
  loading: { path, shell: "opening" },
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
