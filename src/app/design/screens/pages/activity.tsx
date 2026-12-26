import ActivityPage from "@/app/app/activity/page";
import { groupsState } from "../sample/groups";
import { activityHistory } from "../sample/history";
import type { Screens } from "../screen";

const path = "/app/activity";

export const screens: Screens = {
  filled: { path, shell: "app", state: activityHistory, render: () => <ActivityPage /> },
  empty: {
    path,
    shell: "app",
    state: groupsState(),
    answers: { get_ledger_activity: [] },
    render: () => <ActivityPage />,
  },
  loading: { path, shell: "opening" },
  failed: { path, shell: "app", answers: { get_ledger_activity: {} }, render: () => <ActivityPage /> },
};
