import { equalBytes, toPgBytea } from "@/shared/kernel/bytes";
import { sealChat } from "@/groups/infrastructure/message-format";
import { CryptoError } from "@/shared/kernel/crypto-error";
import type { UnlockedAccount } from "@/keys/infrastructure/key-storage";
import {
  decodeSealedChatRow,
  openSealedChatRow,
  type OpenedChatMessage,
  type SealedChatRow,
} from "@/groups/infrastructure/message-wire";
import { useAppStore } from "@/store/app-store";
import { useKeyStore } from "@/keys/application/keys-store";
import type { Database } from "@/shared/backend/database";
import type { GroupSnapshot } from "@/groups/domain/group";
import { rpc } from "@/shared/backend/rpc";
import { RequestError, type RequestErrorCode } from "@/shared/kernel/request-error";
import { unlockAccountKeys, sessionUserId } from "@/keys/application/unlock-account";
import { currentEpochKey, requestGroupKeys } from "@/keys/application/load-group-keys";
import { epochKey } from "@/keys/application/epoch-keys";
import { withCurrentEpoch } from "@/keys/application/rotate-group-key";
import { currentSession, onSessionChange } from "@/shared/backend/session";
import { acceptedMember } from "@/groups/domain/membership";

type SendArgs = Readonly<Extract<Database["public"]["Functions"]["send_message"], { Args: { p_ct: string } }>["Args"]>;

function acceptedMembership(group: GroupSnapshot | undefined, userId: string) {
  return acceptedMember(group?.members, userId);
}

const groupRevocations = new Map<string, number>();
let viewerRevision = 0;
let accountRevision = 0;

function revokeGroup(groupId: string): void {
  groupRevocations.set(groupId, (groupRevocations.get(groupId) ?? 0) + 1);
}

onSessionChange(() => groupRevocations.clear());
useAppStore.subscribe((state, previous) => {
  if (previous.me !== null && state.me?.id !== previous.me.id) viewerRevision += 1;
  if (state.groups === previous.groups) return;
  const keys = useKeyStore.getState();
  const viewer = previous.me?.id ?? keys.userId ?? keys.account?.userId;
  for (const [id, before] of Object.entries(previous.groups)) {
    const after = state.groups[id];
    if (before === after) continue;
    if (after === undefined) {
      revokeGroup(id);
    } else if (viewer !== undefined && before.members !== after.members) {
      const accepted = acceptedMembership(before, viewer);
      if (accepted && acceptedMembership(after, viewer)?.acceptedAt !== accepted.acceptedAt) revokeGroup(id);
    }
  }
});
useKeyStore.subscribe((state, previous) => {
  const before = previous.account;
  const after = state.account;
  if (
    (previous.userId !== null && previous.userId !== state.userId) ||
    (before !== null &&
      before !== after &&
      (after === null ||
        before.userId !== after.userId ||
        before.generation !== after.generation ||
        !equalBytes(before.identityPublicRaw, after.identityPublicRaw)))
  ) {
    accountRevision += 1;
  }
  if (state.groupEpochs !== previous.groupEpochs) {
    for (const id of Object.keys(previous.groupEpochs)) {
      if (state.groupEpochs[id] === undefined) revokeGroup(id);
    }
  }
});

/** Own this operation for one composer draft, including every uncertain retry. */
export function prepareSealedChatSend({
  groupId,
  clientId,
  text,
}: {
  groupId: string;
  clientId: string;
  text: string;
}): { readonly clientId: string; send(): Promise<OpenedChatMessage> } {
  const session = currentSession();
  const viewerAtPrepare = viewerRevision;
  const accountAtPrepare = accountRevision;
  const groupAtPrepare = groupRevocations.get(groupId);
  const initial = useAppStore.getState();
  const initialKeys = useKeyStore.getState();
  let senderId = initial.me?.id ?? initialKeys.userId ?? initialKeys.account?.userId;
  let generation = initialKeys.account?.generation;
  let sent: SendArgs | undefined;
  let refusedEpoch: { epoch: number; error: RequestError } | undefined;
  let stopped: RequestErrorCode | undefined =
    senderId !== undefined &&
    initial.groups[groupId] !== undefined &&
    !acceptedMembership(initial.groups[groupId], senderId)
      ? "not_a_member"
      : undefined;
  let flight: Promise<OpenedChatMessage> | undefined;

  function stop(code: RequestErrorCode): never {
    stopped = code;
    sent = undefined;
    throw new RequestError(code);
  }

  function assertAuthority(): void {
    const app = useAppStore.getState();
    const keys = useKeyStore.getState();
    if (
      !session.isCurrent() ||
      viewerRevision !== viewerAtPrepare ||
      (senderId !== undefined &&
        ((app.me !== null && app.me.id !== senderId) ||
          (keys.userId !== null && keys.userId !== senderId) ||
          (keys.account !== null && keys.account.userId !== senderId)))
    )
      stop("unauthenticated");
    if (accountRevision !== accountAtPrepare || (generation !== undefined && keys.account?.generation !== generation)) {
      stop("stale_account_key");
    }
    const group = app.groups[groupId];
    if (
      groupRevocations.get(groupId) !== groupAtPrepare ||
      (senderId !== undefined && group !== undefined && !acceptedMembership(group, senderId))
    )
      stop("not_a_member");
    if (stopped !== undefined) stop(stopped);
  }

  async function verifiedEpoch(): Promise<{ epoch: number; key: CryptoKey }> {
    try {
      return await currentEpochKey(groupId);
    } catch (error) {
      assertAuthority();
      if (!(error instanceof RequestError) || error.code !== "group_locked") throw error;
      await requestGroupKeys();
      assertAuthority();
      return currentEpochKey(groupId);
    }
  }

  async function attempt(account: UnlockedAccount): Promise<OpenedChatMessage> {
    assertAuthority();
    let key: CryptoKey | null = null;
    let args = sent;
    if (args === undefined) {
      const current = await verifiedEpoch();
      assertAuthority();
      if (refusedEpoch !== undefined && current.epoch <= refusedEpoch.epoch) throw refusedEpoch.error;
      key = current.key;
      const sealed = await sealChat({
        scope: {
          groupId,
          clientId,
          senderId: account.userId,
          senderGeneration: account.generation,
          epoch: current.epoch,
        },
        key,
        signingKey: account.signingKey,
        text,
      });
      assertAuthority();
      args = {
        p_client_id: clientId,
        p_group_id: groupId,
        p_epoch: sealed.epoch,
        p_sender_generation: sealed.senderGeneration,
        p_ct: toPgBytea(sealed.ct),
        p_commitment: toPgBytea(sealed.commitment),
        p_signature: toPgBytea(sealed.signature),
      };
      sent = args;
    }

    let row: SealedChatRow;
    try {
      row = await rpc("send_message", args, decodeSealedChatRow);
    } catch (error) {
      assertAuthority();
      if (error instanceof RequestError && (error.code === "stale_epoch" || error.code === "epoch_rotation_required")) {
        refusedEpoch = { epoch: args.p_epoch, error: new RequestError(error.code) };
        sent = undefined;
      }
      throw error;
    }
    assertAuthority();
    if (row.groupId !== groupId || row.clientId !== clientId || row.senderId !== account.userId) {
      throw new RequestError("invalid_wire");
    }
    if (row.erased) return openSealedChatRow(row);
    if (
      row.epoch !== args.p_epoch ||
      row.senderGeneration !== args.p_sender_generation ||
      row.ct !== args.p_ct ||
      row.commitment !== args.p_commitment ||
      row.signature !== args.p_signature
    ) {
      throw new RequestError("invalid_wire");
    }

    key ??= await epochKey(groupId, args.p_epoch);
    assertAuthority();
    if (key === null) throw new RequestError("group_locked");
    try {
      return await openSealedChatRow(row, key, account.identityPublicRaw);
    } catch (error) {
      if (error instanceof CryptoError) throw new RequestError("invalid_wire");
      throw error;
    }
  }

  async function run(): Promise<OpenedChatMessage> {
    try {
      assertAuthority();
      const userId = await sessionUserId();
      assertAuthority();
      if (senderId !== undefined && userId !== senderId) stop("unauthenticated");
      senderId = userId;
      assertAuthority();
      let account = useKeyStore.getState().account;
      if (account === null) {
        await unlockAccountKeys(userId);
        assertAuthority();
        account = useKeyStore.getState().account;
      }
      if (account === null) throw new RequestError("account_locked");
      generation = account.generation;
      const actor = account;
      return await withCurrentEpoch(groupId, () => attempt(actor));
    } catch (error) {
      if (error instanceof RequestError) {
        switch (error.code) {
          case "stale_account_key":
          case "unauthenticated":
          case "session_revoked":
          case "account_deleted":
          case "not_a_member":
          case "group_not_found":
            stop(error.code);
        }
      }
      throw error;
    } finally {
      assertAuthority();
    }
  }

  return {
    clientId,
    send() {
      flight ??= run().finally(() => {
        flight = undefined;
      });
      return flight;
    },
  };
}
