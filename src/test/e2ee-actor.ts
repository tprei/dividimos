import { planRoomFinalize, type HostRoomView, type RoomFinalizePlan } from "@/lib/assignment-room-bill";
import { generateSymmetricKeyBytes, importAeadKey } from "@/lib/e2ee/aead";
import { equalBytes, fromBase64Url, fromPgBytea, toBase64Url, toPgBytea } from "@/lib/e2ee/bytes";
import type { EpochProof } from "@/lib/e2ee/epoch-proof";
import { verifySignature } from "@/lib/e2ee/identity";
import { openInviteKeyring, sealInviteKeyring } from "@/lib/e2ee/invite-keyring";
import { sealRoomBill, type RoomBillIndex } from "@/lib/e2ee/room-bill";
import {
  openRoomGroupKey, openRoomGuestKeyring, openRoomOwnerKey, sealRoomGroupKey, sealRoomGuestKeyring, sealRoomOwnerKey,
} from "@/lib/e2ee/room-key";
import { endorsementMessage, type KeyringEpochKey } from "@/lib/e2ee/labels";
import { openGroupPix, sealGroupPix, sealOwnPix, type PixVaultV1 } from "@/lib/e2ee/pix-vault";
import {
  decodeGroupPix, decodeInvitePreview, decodeLedgerClaimCapability, decodeLedgerRoomKey, decodeMutationAck,
} from "@/lib/ledger/decode";
import {
  decodeAssignmentRoomLedgerCompletion, decodeAssignmentRoomLedgerGuestRedeem, decodeFinalizeAssignmentRoomResult,
  decodeRoomFinalizationParticipants, type FinalizeAssignmentRoomResult,
} from "@/lib/ledger/decode-assignment-room";
import { exactKeys, fail, int, isRecord } from "@/lib/ledger/decode-expense";
import { sealExpenseVersion } from "@/lib/ledger/facts/envelope";
import type { GroupLedgerState } from "@/lib/ledger/facts/fold";
import { LedgerError } from "@/lib/sync/errors";
import type { WrapInput } from "@/lib/sync/keys";
import { decodeGroupKeyringState, decodeEpochProofs } from "@/lib/sync/keyring-wire";
import {
  decodeExpenseAppendAck, expenseVersionArgs, type ExpenseAppendAck, type ExpenseVersionArgs,
  type SettlementAppendAck, type SettlementVersionArgs, type SettlementVoidAck, type SettlementVoidArgs,
} from "@/lib/sync/ledger-append-args";
import type { ExpenseHistory } from "@/lib/sync/ledger-read";
import type {
  AppendExpenseDeletionInput, AppendExpenseEditInput, AppendExpenseRestoreInput,
  AppendNewExpenseInput, AppendSettlementInput, AppendSettlementVoidInput,
} from "@/lib/sync/ledger-write";
import type { AssignmentBillBreakdown, AssignmentRoomLedgerCompletion } from "@/types/assignment-room";
import type { Database } from "@/types/database";
import type { ExpensePayerPayload, MutationAck } from "@/types/ledger";
import { openActorClaimPreview } from "./e2ee-actor-claim";
import { createActorKeyring, epochProofArgs, sealActorWraps, type ActorPublicKey } from "./e2ee-actor-keyring";
import { actorProjection, type ActorProjection } from "./e2ee-actor-projection";
import { createActorReader } from "./e2ee-actor-read";
import { actorRpcValue, actorRpcVoid, openActorAccount, type ActorAccountOpenings, type ActorSession } from "./e2ee-actor-rpc";
import { createActorWriter, type ExpenseWrite, type PreparedActorWrite } from "./e2ee-actor-write";

export type { ActorSession } from "./e2ee-actor-rpc";
export type { ActorProjection } from "./e2ee-actor-projection";
export type { PendingActorWrite, PreparedActorWrite } from "./e2ee-actor-write";

type LinkCredential = { token: string; linkKey: string };
type LinkPreview = { groupId: string | null; currentEpoch: number | null; sealedKeyring: string | null };
type KeyringOpener = (sealed: { groupId: string; epoch: number; ct: Uint8Array }) => Promise<KeyringEpochKey[]>;
type WrapPin = ActorPublicKey & { identityPublicRaw?: Uint8Array };
type RoomFinalizeArgs = Extract<
  Database["public"]["Functions"]["finalize_assignment_room"], { Args: { p_ledger: unknown } }
>["Args"];

export type PreparedRoomFinalize = RoomFinalizePlan & {
  ledger: ExpenseVersionArgs & { p_room_bill_ct: string };
  guestKeyring: { epoch: number; ct: string } | null;
  args: RoomFinalizeArgs;
  groupId: string;
  send(): Promise<FinalizeAssignmentRoomResult>;
};

export type RoomVersionInput = {
  roomId: string;
  roomKey: Uint8Array;
  bill: AssignmentBillBreakdown;
  participantIndexes: RoomBillIndex[];
  write: Exclude<ExpenseWrite, { kind: "create" }>;
};

export interface E2eeActor {
  readonly userId: string;
  readonly client: ActorSession["client"];
  publicKey(): ActorPublicKey;
  bundle(): { generation: number; bundle: string };
  syncKeyrings(): Promise<void>;
  sync(groupId: string, throughSeq?: number): Promise<GroupLedgerState>;
  projection(groupId: string): ActorProjection;
  history(expenseId: string): Promise<ExpenseHistory>;
  createExpense(input: AppendNewExpenseInput): Promise<ExpenseAppendAck>;
  editExpense(input: AppendExpenseEditInput): Promise<ExpenseAppendAck>;
  deleteExpense(input: AppendExpenseDeletionInput): Promise<ExpenseAppendAck>;
  restoreExpense(input: AppendExpenseRestoreInput): Promise<ExpenseAppendAck>;
  recordSettlement(input: AppendSettlementInput): Promise<SettlementAppendAck>;
  voidSettlement(input: AppendSettlementVoidInput): Promise<SettlementVoidAck>;
  prepareExpense(input: AppendNewExpenseInput): Promise<PreparedActorWrite<ExpenseAppendAck, ExpenseVersionArgs>>;
  prepareEdit(input: AppendExpenseEditInput): Promise<PreparedActorWrite<ExpenseAppendAck, ExpenseVersionArgs>>;
  prepareDeletion(input: AppendExpenseDeletionInput): Promise<PreparedActorWrite<ExpenseAppendAck, ExpenseVersionArgs>>;
  prepareRestore(input: AppendExpenseRestoreInput): Promise<PreparedActorWrite<ExpenseAppendAck, ExpenseVersionArgs>>;
  prepareSettlement(input: AppendSettlementInput): Promise<PreparedActorWrite<SettlementAppendAck, SettlementVersionArgs>>;
  prepareVoid(input: AppendSettlementVoidInput): Promise<PreparedActorWrite<SettlementVoidAck, SettlementVoidArgs>>;
  rotate(groupId: string): Promise<number>;
  releaseReshare(groupId: string, recipient: E2eeActor): Promise<void>;
  joinViaLink(credential: LinkCredential): Promise<MutationAck>;
  claimGuest(credential: LinkCredential): Promise<MutationAck>;
  prepareKeyring(input: { groupId: string; epoch: number; recipients: readonly ActorPublicKey[] }): Promise<{
    proof: EpochProof; wraps: WrapInput[];
  }>;
  wrapEpochs(groupId: string, recipients: readonly ActorPublicKey[]): Promise<WrapInput[]>;
  wrapsForActive(groupId: string, ids: readonly string[]): Promise<WrapInput[]>;
  sealLinkKeyring(groupId: string): Promise<{ sealed: Uint8Array; linkKey: string }>;
  putOwnPix(pix: PixVaultV1): Promise<void>;
  putGroupPix(groupId: string, pix: PixVaultV1): Promise<void>;
  groupPix(groupId: string, payeeId: string): Promise<PixVaultV1 | null>;
  sealRoomKey(input: { roomId: string; groupId?: string }): Promise<{
    roomKey: Uint8Array; ownerKeyCt: Uint8Array; groupKey: { epoch: number; ct: Uint8Array } | null;
  }>;
  openRoomKey(roomId: string): Promise<Uint8Array>;
  prepareRoomFinalize(input: {
    view: HostRoomView; roomKey: Uint8Array; payers: readonly ExpensePayerPayload[];
  }): Promise<PreparedRoomFinalize>;
  prepareRoomVersion(input: RoomVersionInput): Promise<PreparedActorWrite<ExpenseAppendAck, ExpenseVersionArgs>>;
  roomLedgerCompletion(input: { roomId: string; memberToken?: string }): Promise<AssignmentRoomLedgerCompletion>;
  redeemRoomLedgerGuest(input: { roomId: string; memberToken: string; roomKey: Uint8Array }): Promise<MutationAck>;
}

export async function openE2eeActor(session: ActorSession, openings: ActorAccountOpenings = new Map()): Promise<E2eeActor> {
  const { userId, client } = session;
  const account = await openActorAccount(session, openings);
  const ring = createActorKeyring(session, account);
  const reader = createActorReader(session, ring);
  const writer = createActorWriter(session, account, { ...reader, current: ring.current });
  const wrapPins = new Map<string, WrapPin>();
  let ownPixCt: Uint8Array | null = null;

  function rememberContacts(recipients: readonly ActorPublicKey[]) {
    for (const recipient of recipients) {
      if (!wrapPins.has(recipient.userId)) wrapPins.set(recipient.userId, recipient);
    }
  }

  async function wrapRecipients(ids: readonly string[], activeOnly = false): Promise<ActorPublicKey[]> {
    const rows = await ring.directory(ids);
    const recipients: ActorPublicKey[] = [];
    for (const id of new Set(ids)) {
      const keys = rows.filter((row) => row.userId === id).sort((a, b) => a.generation - b.generation);
      const active = keys.find((row) => row.supersededAt === null);
      if (!active) throw new LedgerError("recipient_has_no_keys");
      const pinned = wrapPins.get(id);
      let trusted = active;
      if (pinned) {
        const previous = keys.find((row) => row.generation === pinned.generation);
        if (!previous || !equalBytes(pinned.encryptionPublicRaw, fromPgBytea(previous.encryptionPublicKey)) ||
            (pinned.identityPublicRaw && !equalBytes(pinned.identityPublicRaw, fromPgBytea(previous.identityPublicKey)))) {
          throw new LedgerError("identity_changed");
        }
        trusted = previous;
        for (const row of keys) {
          if (row.generation !== trusted.generation + 1) continue;
          const identityPublicRaw = fromPgBytea(row.identityPublicKey);
          const encryptionPublicRaw = fromPgBytea(row.encryptionPublicKey);
          if (!row.endorsement || !await verifySignature(fromPgBytea(trusted.identityPublicKey),
            endorsementMessage(id, row.generation, identityPublicRaw, encryptionPublicRaw), fromPgBytea(row.endorsement))) break;
          trusted = row;
        }
      }
      if (activeOnly && trusted.generation !== active.generation) throw new LedgerError("identity_changed");
      const key = { userId: id, generation: trusted.generation, encryptionPublicRaw: fromPgBytea(trusted.encryptionPublicKey) };
      wrapPins.set(id, { ...key, identityPublicRaw: fromPgBytea(trusted.identityPublicKey) });
      recipients.push(key);
    }
    return recipients;
  }

  const wrapEpochs = async (groupId: string, recipients: readonly ActorPublicKey[]) => {
    await ring.sync();
    return sealActorWraps({ groupId, recipients, epochs: ring.allEpochs(groupId) });
  };

  async function adoptKeyring(input: { ack: MutationAck; preview: LinkPreview; open: KeyringOpener }) {
    const { ack, preview, open } = input;
    const { groupId } = ack;
    if (preview.groupId !== groupId || preview.currentEpoch === null || preview.sealedKeyring === null) {
      throw new LedgerError("group_locked");
    }
    const epochs = await open({ groupId, epoch: preview.currentEpoch, ct: fromPgBytea(preview.sealedKeyring) });
    if (epochs.length !== preview.currentEpoch) throw new LedgerError("stale_epoch");
    const state = actorRpcValue(await client.rpc("get_group_keyring_state", { p_group_id: groupId }), decodeGroupKeyringState);
    if (state.currentEpoch !== preview.currentEpoch) throw new LedgerError("stale_epoch");
    const proofs = actorRpcValue(await client.rpc("get_group_keyring_proofs", { p_group_id: groupId }), decodeEpochProofs);
    const verify = await ring.proofVerifier(proofs);
    await ring.sync();
    const missing = [];
    for (const entry of epochs) {
      if (await ring.epochKey(groupId, entry.epoch) !== null) continue;
      if (!await verify(groupId, entry)) throw new LedgerError("group_locked");
      missing.push(entry);
    }
    if (missing.length > 0) {
      const recipient = { userId, generation: account.generation, encryptionPublicRaw: account.encryptionPublicRaw };
      const wraps = await sealActorWraps({ groupId, recipients: [recipient], epochs: missing });
      actorRpcVoid(await client.rpc("upload_self_wraps", { p_group_id: groupId, p_wraps: wraps }));
    }
    await reader.sync(groupId);
    return ack;
  }

  return {
    userId, client,
    publicKey: () => ({ userId, generation: account.generation, encryptionPublicRaw: account.encryptionPublicRaw.slice() }),
    bundle: () => ({ generation: account.generation, bundle: account.bundle }),
    syncKeyrings: ring.sync,
    sync: reader.sync,
    history: reader.history,
    projection: (groupId) => actorProjection(reader.state(groupId)),
    createExpense: async (input) => (await writer.expense({ kind: "create", input })).confirm(),
    editExpense: async (input) => {
      const entry = (await reader.sync(input.groupId)).expenses.get(input.expenseId);
      if (entry?.current?.lifecycle === "deleted") throw new LedgerError("expense_deleted");
      return (await writer.expense({ kind: "edit", input })).confirm();
    },
    deleteExpense: async (input) => (await writer.expense({ kind: "lifecycle", input, lifecycle: "deleted" })).confirm(),
    restoreExpense: async (input) => (await writer.expense({ kind: "lifecycle", input, lifecycle: "active" })).confirm(),
    recordSettlement: async (input) => (await writer.settlement(input)).confirm(),
    voidSettlement: async (input) => (await writer.voidWrite(input)).confirm(),
    prepareExpense: (input) => writer.expense({ kind: "create", input }),
    prepareEdit: (input) => writer.expense({ kind: "edit", input }),
    prepareDeletion: (input) => writer.expense({ kind: "lifecycle", input, lifecycle: "deleted" }),
    prepareRestore: (input) => writer.expense({ kind: "lifecycle", input, lifecycle: "active" }),
    prepareSettlement: writer.settlement,
    prepareVoid: writer.voidWrite,
    async rotate(groupId) {
      const state = actorRpcValue(await client.rpc("get_group_keyring_state", { p_group_id: groupId }), decodeGroupKeyringState);
      if (state.currentEpoch === null) throw new LedgerError("group_locked");
      const recipients = await wrapRecipients(state.members.map((member) => member.userId));
      const epoch = state.currentEpoch + 1;
      const { proof, wraps } = await ring.mint({ groupId, epoch, recipients });
      const actual = actorRpcValue(await client.rpc("rotate_group_epoch", {
        p_group_id: groupId, p_expected_epoch: state.currentEpoch, p_wraps: wraps, ...epochProofArgs(proof),
      }), (raw) => isRecord(raw) && exactKeys(raw, ["epoch"], []).ok ? int(raw.epoch, ["epoch"]) : fail([]));
      if (actual !== epoch) throw new LedgerError("invalid_wire");
      await ring.sync();
      return actual;
    },
    async releaseReshare(groupId, recipient) {
      const key = recipient.publicKey();
      const rows = await ring.directory([key.userId]);
      const row = rows.find((candidate) => candidate.userId === key.userId && candidate.generation === key.generation);
      if (!row || !equalBytes(fromPgBytea(row.encryptionPublicKey), key.encryptionPublicRaw)) {
        throw new LedgerError("identity_changed");
      }
      const wraps = await wrapEpochs(groupId, [key]);
      actorRpcVoid(await client.rpc("fulfill_reshare", {
        p_group_id: groupId, p_user_id: key.userId, p_generation: key.generation, p_wraps: wraps,
      }));
      const pin = wrapPins.get(key.userId);
      if (!pin || key.generation >= pin.generation) {
        wrapPins.set(key.userId, { ...key, identityPublicRaw: fromPgBytea(row.identityPublicKey) });
      }
    },
    async joinViaLink({ token, linkKey }) {
      const preview = actorRpcValue(await client.rpc("preview_invite_link", { p_token: token }), decodeInvitePreview);
      const ack = actorRpcValue(await client.rpc("join_via_link", { p_token: token }), decodeMutationAck);
      return adoptKeyring({ ack, preview, open: ({ groupId, ct }) => openInviteKeyring(groupId, fromBase64Url(linkKey), ct) });
    },
    async claimGuest({ token, linkKey }) {
      const preview = actorRpcValue(await client.rpc("resolve_ledger_guest_claim", { p_token: token }), decodeLedgerClaimCapability);
      if (preview.status !== "ready") {
        throw new LedgerError(preview.status === "already_claimed" ? "already_claimed" : "invalid_token");
      }
      await openActorClaimPreview(preview, linkKey);
      const ack = actorRpcValue(await client.rpc("redeem_ledger_guest_claim", { p_token: token }), decodeMutationAck);
      return adoptKeyring({ ack, preview, open: ({ groupId, ct }) => openInviteKeyring(groupId, fromBase64Url(linkKey), ct) });
    },
    async prepareKeyring(input) {
      const prepared = await ring.mint(input);
      rememberContacts(input.recipients);
      return prepared;
    },
    async wrapEpochs(groupId, recipients) {
      const wraps = await wrapEpochs(groupId, recipients);
      rememberContacts(recipients);
      return wraps;
    },
    async wrapsForActive(groupId: string, ids: readonly string[]) {
      return wrapEpochs(groupId, await wrapRecipients(ids, true));
    },
    async sealLinkKeyring(groupId: string) {
      await ring.sync();
      const { sealed, linkKey } = await sealInviteKeyring(groupId, ring.allEpochs(groupId));
      return { sealed, linkKey: toBase64Url(linkKey) };
    },
    async sealRoomKey({ roomId, groupId }: { roomId: string; groupId?: string }) {
      const roomKey = generateSymmetricKeyBytes();
      const ownerKeyCt = await sealRoomOwnerKey({
        roomId, hostUserId: userId, roomKey, ownerKey: account.selfDataKey,
      });
      let groupKey: { epoch: number; ct: Uint8Array } | null = null;
      if (groupId !== undefined) {
        await ring.sync();
        const epochs = ring.allEpochs(groupId);
        const current = epochs[epochs.length - 1];
        groupKey = {
          epoch: current.epoch,
          ct: await sealRoomGroupKey({
            roomId, groupId, epoch: current.epoch, roomKey, epochKey: await importAeadKey(current.key),
          }),
        };
      }
      return { roomKey, ownerKeyCt, groupKey };
    },
    async openRoomKey(roomId: string) {
      const wrap = actorRpcValue(await client.rpc("get_assignment_room_key", { p_room_id: roomId }), decodeLedgerRoomKey);
      if (wrap.kind === "owner") {
        return openRoomOwnerKey({ roomId, hostUserId: userId, ownerKey: account.selfDataKey, ct: fromPgBytea(wrap.ct) });
      }
      await ring.sync();
      const epochKey = await ring.epochKey(wrap.groupId, wrap.epoch);
      if (epochKey === null) throw new LedgerError("group_locked");
      return openRoomGroupKey({ roomId, groupId: wrap.groupId, epoch: wrap.epoch, epochKey, ct: fromPgBytea(wrap.ct) });
    },
    async putOwnPix(pix) {
      const ct = await sealOwnPix({ ...account, userId }, pix);
      actorRpcVoid(await client.rpc("put_my_pix", { p_ct: toPgBytea(ct) }));
      ownPixCt = ct;
    },
    async putGroupPix(groupId, pix) {
      if (ownPixCt === null) throw new Error("putGroupPix needs putOwnPix first");
      await ring.sync();
      const { epoch, key } = ring.current(groupId);
      const ct = await sealGroupPix({ groupId, userId, epoch, key, pix });
      actorRpcVoid(await client.rpc("put_group_pix", {
        p_group_id: groupId, p_epoch: epoch, p_ct: toPgBytea(ct), p_own_ct: toPgBytea(ownPixCt),
      }));
    },
    async groupPix(groupId, payeeId) {
      const row = actorRpcValue(await client.rpc("get_group_pix", { p_group_id: groupId, p_user_id: payeeId }), decodeGroupPix);
      if (row === null) return null;
      await ring.sync();
      const key = await ring.epochKey(groupId, row.epoch);
      if (key === null) throw new LedgerError("group_locked");
      return openGroupPix({ groupId, userId: payeeId, epoch: row.epoch, key, ct: fromPgBytea(row.ct) });
    },
    async prepareRoomFinalize({ view, roomKey, payers }) {
      const roomId = view.room.id;
      const routes = actorRpcValue(await client.rpc("get_room_finalization_participants", {
        p_room_id: roomId, p_expected_revision: view.room.revision,
      }), decodeRoomFinalizationParticipants);
      const plan = planRoomFinalize(view, routes, payers);
      const target = view.groupTarget;
      const groupId = target.kind === "existing" ? target.groupId : crypto.randomUUID();
      const self = { userId, generation: account.generation, encryptionPublicRaw: account.encryptionPublicRaw };
      const minted = target.kind === "new" ? await ring.mint({ groupId, epoch: 1, recipients: [self] }) : null;
      if (minted === null) await ring.sync();
      const epochs = minted === null ? ring.allEpochs(groupId) : [{ epoch: 1, key: minted.raw }];
      const members = minted === null
        ? actorRpcValue(await client.rpc("get_group_keyring_state", { p_group_id: groupId }), decodeGroupKeyringState)
          .members.map((member) => member.userId)
        : [userId];
      const epoch = epochs.length;
      const { money, content, bindings } = plan;
      const sealed = await sealExpenseVersion({
        metadata: {
          kind: "expense_version", groupId, expenseId: roomId, seq: 0, versionNo: 1, authorId: userId,
          authorGeneration: account.generation, epoch, schemaVersion: 1, lifecycle: "active",
          participantUserIds: money.participants.flatMap((p) => p.kind === "user" ? [p.userId] : []).sort(),
          guestIds: money.participants.flatMap((p) => p.kind === "guest" ? [p.guestId] : []).sort(),
          createdAt: new Date().toISOString(),
        },
        money, content, epochKey: await importAeadKey(epochs[epoch - 1].key), signingKey: account.signingKey,
        prevHash: new Uint8Array(32),
      });
      const billCt = await sealRoomBill({
        roomId, key: await importAeadKey(roomKey), bill: plan.bill, participantIndexes: plan.participantIndexes,
      });
      const ledger = { ...expenseVersionArgs(sealed, { clientId: roomId }), p_room_bill_ct: toPgBytea(billCt) };
      const invitees = bindings.flatMap(({ kind, participantId }) =>
        kind === "user" && !members.includes(participantId) ? [participantId] : []);
      const guestKeyring = bindings.some(({ kind }) => kind === "guest")
        ? { epoch, ct: toPgBytea(await sealRoomGuestKeyring({ roomId, groupId, roomKey, epochs })) }
        : null;
      const args: RoomFinalizeArgs = {
        p_room_id: roomId,
        p_expected_revision: view.room.revision,
        p_ledger: ledger,
        p_group_keyring: minted === null ? null : {
          groupId, wraps: minted.wraps, creatorGeneration: minted.proof.creatorGeneration,
          commitment: toPgBytea(minted.proof.commitment), signature: toPgBytea(minted.proof.signature),
        },
        p_invitee_wraps: await sealActorWraps({ groupId, recipients: await wrapRecipients(invitees), epochs }),
        p_guest_keyring: guestKeyring,
        p_bindings: bindings,
      };
      return {
        ...plan, ledger, guestKeyring, args, groupId,
        send: async () => actorRpcValue(await client.rpc("finalize_assignment_room", args), decodeFinalizeAssignmentRoomResult),
      };
    },
    prepareRoomVersion: ({ roomId, roomKey, bill, participantIndexes, write }) => writer.expense(write, async (args) => {
      const billCt = await sealRoomBill({
        roomId, key: await importAeadKey(roomKey), participantIndexes,
        bill: { ...bill, versionNo: args.p_version_no, status: args.p_lifecycle },
      });
      return actorRpcValue(await client.rpc("append_room_expense_version", {
        p_room_id: roomId, p_version: args, p_room_bill_ct: toPgBytea(billCt),
      }), decodeExpenseAppendAck);
    }),
    async roomLedgerCompletion({ roomId, memberToken }) {
      return actorRpcValue(await client.rpc("get_assignment_room_ledger_completion", {
        p_room_id: roomId, ...(memberToken === undefined ? {} : { p_member_token: memberToken }),
      }), decodeAssignmentRoomLedgerCompletion);
    },
    async redeemRoomLedgerGuest({ roomId, memberToken, roomKey }) {
      const { ack, keyring } = actorRpcValue(await client.rpc("redeem_assignment_room_ledger_guest", {
        p_room_id: roomId, p_member_token: memberToken,
      }), decodeAssignmentRoomLedgerGuestRedeem);
      if (keyring === null) return ack;
      return adoptKeyring({ ack, preview: keyring, open: (sealed) => openRoomGuestKeyring({ ...sealed, roomId, roomKey }) });
    },
  };
}
