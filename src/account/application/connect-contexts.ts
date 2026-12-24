import {
  groupHasNewEvents,
  groupMoneyPublished,
  groupRefreshStarted,
} from "@/groups/application/group-read-connections";
import { sealRoomExpenseVersion } from "@/expenses/application/room-expense-version";
import { runBootstrap } from "@/lib/sync/bootstrap";
import { loadNewEvents } from "@/lib/sync/ledger-conversation-read";
import { refreshStaleExpenses } from "@/lib/sync/ledger-expense-read";
import { refreshStaleSettlements } from "@/lib/sync/ledger-settlement-read";
import { prepareRoomExpenseVersion } from "@/lib/sync/room-ledger-version";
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
