import { GroupDetailPage } from "@/shell/ui/group-page/group-detail-page";
import { groupsState, truco } from "../sample/groups";
import { roomInTruco } from "../sample/rooms";
import { guestOwesTwo } from "../sample/truco-balances";
import type { RenderedScreen, Screens } from "../screen";

const address = { path: `/app/groups/${truco.group.id}`, params: { id: truco.group.id } };

const invite: RenderedScreen = {
  ...address,
  shell: "app",
  search: "tab=membros&convidar=1",
  render: () => <GroupDetailPage />,
};

const withoutBills = {
  ...truco,
  balances: truco.balances.map((balance) => ({ ...balance, netCents: 0 })),
  recentExpenses: [],
  expenseCount: 0,
};

export const screens: Screens = {
  filled: {
    ...address,
    shell: "app",
    state: { openAssignmentRoomsByGroupId: { [truco.group.id]: [roomInTruco] } },
    render: () => <GroupDetailPage />,
  },
  empty: { ...address, shell: "app", state: groupsState(withoutBills), render: () => <GroupDetailPage /> },
  loading: { ...address, shell: "opening" },
  "guest-owes": {
    ...address,
    shell: "app",
    search: "tab=saldos",
    state: groupsState(guestOwesTwo),
    render: () => <GroupDetailPage />,
  },
  invite,
  "invite-empty": { ...invite, state: groupsState(truco) },
};
