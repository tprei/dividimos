import { ProfileScreen } from "@/account/ui/profile/profile-screen";
import { groupsState } from "../sample/groups";
import { openOnPhone } from "../sample/phones";
import type { Screens } from "../screen";

const path = "/app/profile";

export const screens: Screens = {
  filled: {
    path,
    shell: "app",
    state: { ownPix: { kind: "ready", type: "email", hint: "m•••••@example.com" } },
    render: () => <ProfileScreen />,
  },
  empty: {
    path,
    shell: "app",
    state: { ...groupsState(), ownPix: { kind: "missing" } },
    render: () => <ProfileScreen />,
  },
  loading: { path, shell: "opening" },
  install: {
    path,
    shell: "app",
    state: { ownPix: { kind: "ready", type: "email", hint: "m•••••@example.com" } },
    prepare: () => openOnPhone("android"),
    render: () => <ProfileScreen />,
  },
};
