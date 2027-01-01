import {
  groupHasNewEvents,
  groupLeftBehind,
  groupMoneyPublished,
  groupRefreshStarted,
} from "@/groups/application/group-read-connections";
import { enterExpenseRoom } from "@/expenses/application/enter-expense-room";
import { sealRoomExpenseVersion } from "@/expenses/application/room-expense-version";
import { startUp } from "@/account/application/start-up";
import { readLeftBehindGroup } from "@/conversations/application/load-all-groups";
import { loadNewEvents } from "@/conversations/application/load-conversation";
import { endLandedDmAttempts } from "@/conversations/application/quick-expense-attempts";
import { loadStaleExpenses } from "@/expenses/application/load-expenses";
import { loadStaleSettlements } from "@/settlements/application/load-payment";
import { endLandedMemberPayments } from "@/settlements/application/landed-payments";
import { endLandedReceipts } from "@/settlements/application/receive-from-guest";
import { enterGroupRoom } from "@/rooms/application/enter-group-room";
import { resealHostedRoomKeys } from "@/rooms/application/keep-hosted-room-keys";
import { prepareRoomExpenseVersion } from "@/rooms/application/room-expense-version";
import { useKeyStore } from "@/keys/application/keys-store";
import { loadOpenRooms, reopenSealedRooms } from "@/rooms/application/load-rooms";
import { loadSignedInAccount } from "@/rooms/application/start-up-connection";
import { logSyncFailure } from "@/shared/kernel/request-error";
import { leaveReplacedAccountKeys } from "./replaced-account-keys";

groupRefreshStarted.connect((groupId) => void loadOpenRooms(groupId));
groupMoneyPublished.connect((read) => {
  loadStaleExpenses(read);
  loadStaleSettlements(read);
  endLandedReceipts(read);
  endLandedMemberPayments(read);
  endLandedDmAttempts(read);
});
groupHasNewEvents.connect((groupId) => loadNewEvents(groupId));
groupLeftBehind.connect((groupId) => readLeftBehindGroup(groupId));
sealRoomExpenseVersion.connect((version) => prepareRoomExpenseVersion(version));
enterExpenseRoom.connect((entry) => enterGroupRoom(entry));
loadSignedInAccount.connect(() => startUp());
useKeyStore.subscribe((state, previous) => {
  if (state.openedEpochs > previous.openedEpochs) reopenSealedRooms();
  if (state.account !== previous.account) void resealHostedRoomKeys();
  const newlyClosed = state.lockedGroupIds.some((id) => !previous.lockedGroupIds.includes(id));
  const newlyFlagged = state.rotationRequiredGroupIds.some((id) => !previous.rotationRequiredGroupIds.includes(id));
  if (newlyClosed || newlyFlagged) {
    void leaveReplacedAccountKeys().catch((error: unknown) =>
      logSyncFailure("[keys] reading whether the account keys were replaced failed:", error),
    );
  }
});
