import { useKeyStore } from "@/keys/application/keys-store";
import { fetchDirectoryRows } from "@/keys/application/trusted-keys";
import { supersedeHeldAccount } from "@/keys/application/unlock-account";
import { loadPendingDeviceHandover } from "@/keys/infrastructure/device-handover-storage";
import { keepHostedRoomKeys } from "@/rooms/application/keep-hosted-room-keys";
import { currentSession } from "@/shared/backend/session";
import { withinDeadline } from "@/shared/backend/write-deadline";
import { coalescedRead } from "@/store/read-status";

const OWN_KEYS_READ_KEY = "ownAccountKeys";

export function leaveReplacedAccountKeys(): Promise<void> {
  return coalescedRead(OWN_KEYS_READ_KEY, leaveIfReplaced);
}

async function leaveIfReplaced(): Promise<void> {
  const { account } = useKeyStore.getState();
  if (account === null) return;
  const session = currentSession();
  const rows = await fetchDirectoryRows([account.userId]);
  const active = rows.find((row) => row.userId === account.userId && row.supersededAt === null);
  if (active === undefined || active.generation <= account.generation) return;
  const replacementMadeHere = await loadPendingDeviceHandover(account.userId);
  if (replacementMadeHere !== null) return;
  await withinDeadline(keepHostedRoomKeys()).catch(() => undefined);
  await supersedeHeldAccount(account, session);
}
