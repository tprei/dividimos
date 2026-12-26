import GroupsPage from "@/app/app/groups/page";
import { newYear } from "../sample/conversations";
import { floripa, groupsState, truco, vizinhos } from "../sample/groups";
import { invitationToChurrasco, settledRepublica } from "../sample/history";
import type { Screens } from "../screen";

const path = "/app/groups";
const everything = groupsState(truco, vizinhos, floripa, settledRepublica, invitationToChurrasco, newYear);

export const screens: Screens = {
  filled: { path, shell: "app", state: everything, render: () => <GroupsPage /> },
  empty: { path, shell: "app", state: groupsState(), render: () => <GroupsPage /> },
  loading: { path, shell: "opening" },
  archived: { path, search: "view=archived", shell: "app", state: everything, render: () => <GroupsPage /> },
};
