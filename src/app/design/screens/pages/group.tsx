import { GroupDetailPage } from "@/shell/ui/group-page/group-detail-page";
import { groupsState, truco } from "../sample/groups";
import { roomInTruco } from "../sample/rooms";
import type { Screens } from "../screen";

const address = { path: `/app/groups/${truco.group.id}`, params: { id: truco.group.id } };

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
};
