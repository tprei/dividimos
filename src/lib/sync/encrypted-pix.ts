import { fromPgBytea, toPgBytea } from "@/lib/e2ee/bytes";
import { E2eeError } from "@/lib/e2ee/errors";
import type { UnlockedAccount } from "@/lib/e2ee/keystore";
import {
  openGroupPix,
  openOwnPix,
  pixHint,
  sealGroupPix,
  sealOwnPix,
  type PixVaultV1,
} from "@/lib/e2ee/pix-vault";
import { decodeGroupPix, decodeMyPix } from "@/lib/ledger/decode";
import { useAppStore } from "@/stores/app-store";
import { useKeyStore } from "@/stores/key-store";
import type { GroupPixCiphertext, MyPixCiphertext } from "@/types/ledger";
import { getAuthGeneration, rpc, rpcVoid } from "./client";
import { LedgerError } from "./errors";
import { currentEpochKey, epochKey, withCurrentEpoch } from "./keys";

export type PixVaultOutcome =
  | { kind: "ready"; pix: PixVaultV1; hint: string }
  | { kind: "missing" }
  | { kind: "invalid" }
  | { kind: "locked" };

function requireAccount(): UnlockedAccount {
  const account = useKeyStore.getState().account;
  if (account === null) throw new LedgerError("account_locked");
  return account;
}

/** Seals the key under this account's self-data key; a changed key drops every sharing row server-side. */
export async function saveMyPix(pix: PixVaultV1): Promise<void> {
  const account = requireAccount();
  const auth = getAuthGeneration();
  const ct = await sealOwnPix(account, pix);
  await rpcVoid("put_my_pix", { p_ct: toPgBytea(ct) });
  if (getAuthGeneration() !== auth) throw new LedgerError("unauthenticated");
  await reshareMyPix(pix);
}

export async function publishGroupPix(groupId: string, pix: PixVaultV1): Promise<void> {
  const { userId } = requireAccount();
  await withCurrentEpoch(groupId, async () => {
    const { epoch, key } = await currentEpochKey(groupId);
    const ct = await sealGroupPix({ groupId, userId, epoch, key, pix });
    await rpcVoid("put_group_pix", { p_group_id: groupId, p_epoch: epoch, p_ct: toPgBytea(ct) });
  });
}

/**
 * Re-publishes the saved key to every group this account is accepted in. A
 * group the server refuses keeps its missing key; bootstrap, accept and
 * keyring events call this again until it lands.
 */
export async function reshareMyPix(pix: PixVaultV1): Promise<void> {
  const { me, groups } = useAppStore.getState();
  if (me === null) return;
  const accepted = Object.values(groups)
    .filter((snapshot) => snapshot.members.some(
      (member) => member.userId === me.id && member.status === "accepted",
    ))
    .map((snapshot) => snapshot.group.id);
  for (const groupId of accepted) {
    try {
      await publishGroupPix(groupId, pix);
    } catch (error) {
      if (!(error instanceof LedgerError)) throw error;
      console.error(`[pix] re-sharing the key with a group failed: ${error.code}`);
    }
  }
}

export async function readMyPix(): Promise<PixVaultOutcome> {
  const account = useKeyStore.getState().account;
  if (account === null) return { kind: "locked" };
  const row: MyPixCiphertext = await rpc("get_my_pix", {}, decodeMyPix);
  if (row.ct === null) return { kind: "missing" };
  return openOutcome(openOwnPix(account, fromPgBytea(row.ct)));
}

export async function readGroupPix(groupId: string, userId: string): Promise<PixVaultOutcome> {
  const row: GroupPixCiphertext | null = await rpc(
    "get_group_pix",
    { p_group_id: groupId, p_user_id: userId },
    decodeGroupPix,
  );
  if (row === null) return { kind: "missing" };
  const key = await epochKey(groupId, row.epoch);
  if (key === null) return { kind: "locked" };
  return openOutcome(openGroupPix({ groupId, userId, epoch: row.epoch, key, ct: fromPgBytea(row.ct) }));
}

function openOutcome(promise: Promise<PixVaultV1>): Promise<PixVaultOutcome> {
  return promise.then(
    (pix) => ({ kind: "ready", pix, hint: pixHint(pix) }),
    (error: unknown) => {
      if (error instanceof E2eeError) return { kind: "invalid" };
      throw error;
    },
  );
}
