import {
  groupHasNewEvents,
  groupMoneyPublished,
  groupRefreshStarted,
} from "@/groups/application/group-read-connections";
import { sealRoomExpenseVersion } from "@/expenses/application/room-expense-version";
import { runBootstrap } from "@/account/application/start-up";
import { loadNewEvents } from "@/conversations/application/load-conversation";
import { refreshStaleExpenses } from "@/expenses/application/load-expenses";
import { refreshStaleSettlements } from "@/settlements/application/load-payment";
import { prepareRoomExpenseVersion } from "@/rooms/application/room-expense-version";
import { refreshOpenAssignmentRooms } from "@/rooms/application/load-rooms";
import { loadSignedInAccount } from "@/rooms/application/start-up-connection";

groupRefreshStarted.connect((groupId) => void refreshOpenAssignmentRooms(groupId));
groupMoneyPublished.connect((read) => {
  refreshStaleExpenses(read);
  refreshStaleSettlements(read);
});
groupHasNewEvents.connect((groupId) => loadNewEvents(groupId));
sealRoomExpenseVersion.connect((version) => prepareRoomExpenseVersion(version));
loadSignedInAccount.connect(() => runBootstrap());
