import SettingsPage from "@/app/app/settings/page";
import { allowSampleAi, newAccount, protectedAccount, unlockSampleAccount } from "../sample/account";
import { groupsState } from "../sample/groups";
import { openOnPhone } from "../sample/phones";
import type { RenderedScreen, Screens } from "../screen";

const path = "/app/settings";

const filled: RenderedScreen = {
  path,
  shell: "app",
  answers: protectedAccount,
  state: {
    blockedUsers: [{ id: "vitor", handle: "vitorsalles", name: "Vitor Salles", avatarUrl: null, isBot: false }],
  },
  prepare: () => {
    unlockSampleAccount();
    allowSampleAi();
  },
  render: () => <SettingsPage />,
};

export const screens: Screens = {
  filled,
  empty: {
    path,
    shell: "app",
    answers: newAccount,
    state: { ...groupsState(), blockedUsers: [] },
    prepare: unlockSampleAccount,
    render: () => <SettingsPage />,
  },
  loading: { path, shell: "opening" },
  iphone: {
    ...filled,
    prepare: () => {
      filled.prepare?.();
      openOnPhone("iphone");
    },
  },
  delete: { ...filled, search: "excluir=1" },
};
