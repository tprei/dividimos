import * as z from "zod/mini";
import {
  planRoomFinalize,
  type GroupGuestsOfRoom,
  type HostRoomView,
  type RoomFinalizePlan,
} from "@/rooms/domain/room-bill";
import { generateSymmetricKeyBytes, importAeadKey } from "@/keys/infrastructure/encryption";
import { equalBytes, fromBase64Url, fromPgBytea, toBase64Url, toPgBytea } from "@/shared/kernel/bytes";
import type { EpochProof } from "@/keys/infrastructure/epoch-proof";
import {
  openGroupPhoto,
  openGroupProfile,
  sealGroupPhoto,
  sealGroupProfile,
  sealInviteProfile,
} from "@/groups/infrastructure/group-profile-format";
import type { GroupProfileV1, GroupProfileWire, InviteProfileV1 } from "@/groups/domain/group-profile";
import { openInviteKeyring, sealInviteKeyring } from "@/keys/infrastructure/invite-keyring";
import { sealRoomBill } from "@/rooms/infrastructure/room-bill-format";
import { type RoomBillIndex, type AssignmentBillBreakdown, type RoomLedgerCompletion } from "@/rooms/domain/room";
import {
  openRoomGroupKey,
  openRoomGuestKeyring,
  openRoomOwnerKey,
  sealRoomGroupKey,
  sealRoomGuestKeyring,
  sealRoomOwnerKey,
} from "@/rooms/infrastructure/room-key";
import { type KeyringEpochKey } from "@/keys/infrastructure/labels";
import { openGroupPix, sealGroupPix, sealOwnPix } from "@/settlements/infrastructure/pix-key-format";
import type { PixVaultV1 } from "@/settlements/domain/pix-key";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import { decodeGroupPix } from "@/settlements/infrastructure/pix-key-wire";
import { claimLinkCredentials, inviteLinkCredentials } from "@/groups/infrastructure/invite-credentials";
import { decodeInvitePreview } from "@/groups/infrastructure/invite-wire";
import {
  decodeLedgerRoomKey,
  decodeRoomLedgerCompletion,
  decodeRoomLedgerGuestRedeem,
  decodeRoomFinalizationParticipants,
} from "@/rooms/infrastructure/room-wire";
import { decodeWire, WireInt } from "@/shared/kernel/wire";
import { decodeGroupPhotoCt } from "@/groups/infrastructure/group-profile-wire";
import { decodeFinalizeSealedRoomResult, type FinalizeSealedRoomResult } from "@/rooms/infrastructure/sealed-room-wire";
import { sealExpenseVersion } from "@/ledger/infrastructure/fact-envelope";
import type { GroupLedgerState } from "@/ledger/domain/fold";
import { RequestError } from "@/shared/kernel/request-error";
import type { WrapInput } from "@/keys/application/wrap-epochs";
import { decodeGroupKeyringState } from "@/keys/infrastructure/keyring-wire";
import {
  decodeExpenseAppendAck,
  expenseVersionArgs,
  type ExpenseAppendAck,
  type ExpenseVersionArgs,
  type SettlementAppendAck,
  type SettlementVersionArgs,
  type SettlementVoidAck,
  type SettlementVoidArgs,
} from "@/ledger/infrastructure/append-wire";
import type { ExpenseHistory } from "@/ledger/application/load-ledger";
import type {
  AppendExpenseDeletionInput,
  AppendExpenseEditInput,
  AppendExpenseRestoreInput,
  AppendNewExpenseInput,
  AppendSettlementInput,
  AppendSettlementVoidInput,
} from "@/ledger/application/write-inputs";
import { sealCreationProfile } from "@/groups/application/group-profile";
import type { Database } from "@/shared/backend/database";
import type { MutationAck } from "@/ledger/domain/mutation-ack";
import type { ExpensePayerPayload } from "@/ledger/domain/expense-record";
import { openActorClaimPreview, resolveActorClaim } from "./e2ee-actor-claim";
import { createActorKeyring, epochProofArgs, sealActorWraps, type ActorPublicKey } from "./e2ee-actor-keyring";
import { actorProjection, type ActorProjection } from "./e2ee-actor-projection";
import { createActorReader } from "./e2ee-actor-read";
import {
  actorRpcValue,
  actorRpcVoid,
  openActorAccount,
  readGroupLedgerMetadata,
  type ActorAccountOpenings,
  type ActorSession,
} from "./e2ee-actor-rpc";
import { createActorWriter, type ExpenseWrite, type PreparedActorWrite } from "./e2ee-actor-write";

export type { ActorSession } from "./e2ee-actor-rpc";
export type { ActorProjection } from "./e2ee-actor-projection";
export type { PendingActorWrite, PreparedActorWrite } from "./e2ee-actor-write";

const RotateEpochSchema = z.pipe(
  z.strictObject({ epoch: WireInt }),
  z.transform(({ epoch }) => epoch),
);

type LinkCredential = { token: string; linkKey: string };
type LinkPreview = { groupId: string | null; currentEpoch: number | null; sealedKeyring: string | null };
type KeyringOpener = (sealed: { groupId: string; epoch: number; ct: Uint8Array }) => Promise<KeyringEpochKey[]>;
type WrapPin = ActorPublicKey & { identityPublicRaw?: Uint8Array };
type RoomFinalizeArgs = Extract<
  Database["public"]["Functions"]["finalize_assignment_room"],
  { Args: { p_ledger: unknown } }
>["Args"];

export type PreparedRoomFinalize = RoomFinalizePlan & {
  ledger: ExpenseVersionArgs & { p_room_bill_ct: string };
  guestKeyring: { epoch: number; ct: string } | null;
  args: RoomFinalizeArgs;
  groupId: string;
  send(): Promise<FinalizeSealedRoomResult>;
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
  loadGroupKeys(): Promise<void>;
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
  prepareSettlement(
    input: AppendSettlementInput,
  ): Promise<PreparedActorWrite<SettlementAppendAck, SettlementVersionArgs>>;
  prepareVoid(input: AppendSettlementVoidInput): Promise<PreparedActorWrite<SettlementVoidAck, SettlementVoidArgs>>;
  rotate(groupId: string): Promise<number>;
  releaseReshare(groupId: string, recipient: E2eeActor): Promise<void>;
  joinByLink(credential: LinkCredential): Promise<MutationAck>;
  claimGuest(credential: LinkCredential): Promise<MutationAck>;
  prepareKeyring(input: { groupId: string; epoch: number; recipients: readonly ActorPublicKey[] }): Promise<{
    proof: EpochProof;
    wraps: WrapInput[];
    raw: Uint8Array;
  }>;
  wrapEpochs(groupId: string, recipients: readonly ActorPublicKey[]): Promise<WrapInput[]>;
  wrapsForActive(groupId: string, ids: readonly string[]): Promise<WrapInput[]>;
  sealLinkKeyring(groupId: string, key?: Uint8Array): Promise<{ sealed: Uint8Array; linkKey: string }>;
  openGroupProfileWire(groupId: string, wire: GroupProfileWire): Promise<GroupProfileV1>;
  sealInviteCapsule(input: {
    groupId: string;
    linkKey: Uint8Array;
  }): Promise<{ ct: Uint8Array; epoch: number; revision: number }>;
  putOwnPix(pix: PixVaultV1): Promise<void>;
  putGroupPix(groupId: string, pix: PixVaultV1): Promise<void>;
  groupPix(groupId: string, payeeId: string): Promise<PixVaultV1 | null>;
  sealRoomKey(input: { roomId: string; groupId?: string }): Promise<{
    roomKey: Uint8Array;
    ownerKeyCt: Uint8Array;
    groupRoomKey: { epoch: number; ct: Uint8Array } | null;
  }>;
  openRoomKey(roomId: string): Promise<Uint8Array>;
  prepareRoomFinalize(input: {
    view: HostRoomView;
    roomKey: Uint8Array;
    payers: readonly ExpensePayerPayload[];
    groupGuests?: GroupGuestsOfRoom;
  }): Promise<PreparedRoomFinalize>;
  prepareRoomVersion(input: RoomVersionInput): Promise<PreparedActorWrite<ExpenseAppendAck, ExpenseVersionArgs>>;
  roomLedgerCompletion(input: { roomId: string; memberToken?: string }): Promise<RoomLedgerCompletion>;
  /** `shownAtSeq` forges the number of a phone that is offered nothing, so it reaches the refusals past that check. */
  redeemRoomLedgerGuest(input: {
    roomId: string;
    memberToken: string;
    roomKey: Uint8Array;
    shownAtSeq?: number;
  }): Promise<MutationAck>;
}

export async function openE2eeActor(
  session: ActorSession,
  openings: ActorAccountOpenings = new Map(),
): Promise<E2eeActor> {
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

  async function wrapRecipients(ids: readonly string[]): Promise<ActorPublicKey[]> {
    const rows = await ring.directory(ids);
    return [...new Set(ids)].map((id) => {
      const active = rows.find((row) => row.userId === id && row.supersededAt === null);
      if (!active) throw new RequestError("recipient_has_no_keys");
      const identityPublicRaw = fromPgBytea(active.identityPublicKey);
      const key = {
        userId: id,
        generation: active.generation,
        encryptionPublicRaw: fromPgBytea(active.encryptionPublicKey),
      };
      const pinned = wrapPins.get(id);
      const unchanged =
        pinned?.generation === key.generation &&
        equalBytes(pinned.encryptionPublicRaw, key.encryptionPublicRaw) &&
        (!pinned.identityPublicRaw || equalBytes(pinned.identityPublicRaw, identityPublicRaw));
      if (pinned && !unchanged && key.generation <= pinned.generation) throw new RequestError("identity_changed");
      wrapPins.set(id, { ...key, identityPublicRaw });
      return key;
    });
  }

  const wrapEpochs = async (groupId: string, recipients: readonly ActorPublicKey[]) => {
    await ring.sync();
    return sealActorWraps({ groupId, recipients, epochs: ring.allEpochs(groupId) });
  };

  async function adoptKeyring(input: { ack: MutationAck; preview: LinkPreview; open: KeyringOpener }) {
    const { ack, preview, open } = input;
    const { groupId } = ack;
    if (preview.groupId !== groupId || preview.currentEpoch === null || preview.sealedKeyring === null) {
      throw new RequestError("group_locked");
    }
    const epochs = await open({ groupId, epoch: preview.currentEpoch, ct: fromPgBytea(preview.sealedKeyring) });
    if (epochs.length !== preview.currentEpoch) throw new RequestError("stale_epoch");
    const state = actorRpcValue(
      await client.rpc("get_group_keyring_state", { p_group_id: groupId }),
      decodeGroupKeyringState,
    );
    if (state.currentEpoch !== preview.currentEpoch) throw new RequestError("stale_epoch");
    const verify = await ring.proofVerifier(state.epochs);
    await ring.sync();
    const missing = [];
    for (const entry of epochs) {
      if ((await ring.epochKey(groupId, entry.epoch)) !== null) continue;
      if (!(await verify(groupId, entry))) throw new RequestError("group_locked");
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

  async function epochKey(groupId: string, epoch: number): Promise<CryptoKey> {
    let key = await ring.epochKey(groupId, epoch);
    if (key === null) {
      await ring.sync();
      key = await ring.epochKey(groupId, epoch);
    }
    if (key === null) throw new RequestError("group_locked");
    return key;
  }

  async function profileWire(groupId: string): Promise<GroupProfileWire> {
    const { profile } = await readGroupLedgerMetadata(client, groupId);
    if (profile === null) throw new RequestError("invalid_operation");
    return profile;
  }

  async function openProfile(groupId: string, wire: GroupProfileWire): Promise<GroupProfileV1> {
    return openGroupProfile({
      groupId,
      epoch: wire.epoch,
      revision: wire.revision,
      key: await epochKey(groupId, wire.epoch),
      ct: fromPgBytea(wire.ct),
    });
  }

  async function openPhoto(groupId: string, epoch: number, photoId: string): Promise<Uint8Array> {
    const ct = actorRpcValue(
      await client.rpc("get_group_profile_photo", { p_group_id: groupId, p_photo_id: photoId }),
      decodeGroupPhotoCt,
    );
    if (ct === null) throw new RequestError("invalid_payload");
    return openGroupPhoto({
      groupId,
      epoch,
      photoId,
      key: await epochKey(groupId, epoch),
      ct: fromPgBytea(ct),
    });
  }

  async function setProfile(input: {
    groupId: string;
    expectedRevision: number;
    value: GroupProfileV1;
    photo: { photoId: string; jpeg: Uint8Array } | null;
  }): Promise<GroupProfileWire> {
    const { groupId, expectedRevision, value, photo } = input;
    const { epoch } = ring.current(groupId);
    const key = await epochKey(groupId, epoch);
    const revision = expectedRevision + 1;
    const profileCt = await sealGroupProfile({ groupId, epoch, revision, key, value });
    const photoArgs =
      photo === null
        ? {}
        : {
            p_photo_id: photo.photoId,
            p_photo_ct: toPgBytea(
              await sealGroupPhoto({ groupId, epoch, photoId: photo.photoId, key, bytes: photo.jpeg }),
            ),
          };
    actorRpcVoid(
      await client.rpc("set_group_avatar", {
        p_group_id: groupId,
        p_expected_profile_revision: expectedRevision,
        p_profile_epoch: epoch,
        p_profile_ct: toPgBytea(profileCt),
        ...photoArgs,
      }),
    );
    return { epoch, revision, ct: toPgBytea(profileCt) };
  }

  async function profileAtCurrentEpoch(groupId: string): Promise<{ wire: GroupProfileWire; value: GroupProfileV1 }> {
    const wire = await profileWire(groupId);
    const value = await openProfile(groupId, wire);
    await ring.sync();
    // A profile sealed under an older epoch is re-sealed under the current one before use.
    if (wire.epoch === ring.current(groupId).epoch) return { wire, value };
    const photo =
      value.avatar.kind === "photo"
        ? { photoId: value.avatar.photoId, jpeg: await openPhoto(groupId, wire.epoch, value.avatar.photoId) }
        : null;
    return { wire: await setProfile({ groupId, expectedRevision: wire.revision, value, photo }), value };
  }

  return {
    userId,
    client,
    publicKey: () => ({
      userId,
      generation: account.generation,
      encryptionPublicRaw: account.encryptionPublicRaw.slice(),
    }),
    bundle: () => ({ generation: account.generation, bundle: account.bundle }),
    loadGroupKeys: ring.sync,
    openGroupProfileWire: openProfile,
    sync: reader.sync,
    history: reader.history,
    projection: (groupId) => actorProjection(reader.state(groupId)),
    createExpense: async (input) => (await writer.expense({ kind: "create", input })).confirm(),
    editExpense: async (input) => {
      const entry = (await reader.sync(input.groupId)).expenses.get(input.expenseId);
      if (entry?.current?.lifecycle === "deleted") throw new RequestError("expense_deleted");
      return (await writer.expense({ kind: "edit", input })).confirm();
    },
    deleteExpense: async (input) =>
      (await writer.expense({ kind: "lifecycle", input, lifecycle: "deleted" })).confirm(),
    restoreExpense: async (input) =>
      (await writer.expense({ kind: "lifecycle", input, lifecycle: "active" })).confirm(),
    recordSettlement: async (input) => (await writer.settlement(input)).confirm(),
    voidSettlement: async (input) => (await writer.voidWrite(input)).confirm(),
    prepareExpense: (input) => writer.expense({ kind: "create", input }),
    prepareEdit: (input) => writer.expense({ kind: "edit", input }),
    prepareDeletion: (input) => writer.expense({ kind: "lifecycle", input, lifecycle: "deleted" }),
    prepareRestore: (input) => writer.expense({ kind: "lifecycle", input, lifecycle: "active" }),
    prepareSettlement: writer.settlement,
    prepareVoid: writer.voidWrite,
    async rotate(groupId) {
      const state = actorRpcValue(
        await client.rpc("get_group_keyring_state", { p_group_id: groupId }),
        decodeGroupKeyringState,
      );
      if (state.currentEpoch === null) throw new RequestError("group_locked");
      for (const key of await wrapRecipients(state.pending.map(({ userId: pendingId }) => pendingId))) {
        actorRpcVoid(
          await client.rpc("fulfill_reshare", {
            p_group_id: groupId,
            p_user_id: key.userId,
            p_generation: key.generation,
            p_wraps: await wrapEpochs(groupId, [key]),
          }),
        );
      }
      const recipients = await wrapRecipients(state.members.map((member) => member.userId));
      const epoch = state.currentEpoch + 1;
      const { proof, wraps } = await ring.mint({ groupId, epoch, recipients });
      const actual = actorRpcValue(
        await client.rpc("rotate_group_epoch", {
          p_group_id: groupId,
          p_expected_epoch: state.currentEpoch,
          p_wraps: wraps,
          ...epochProofArgs(proof),
        }),
        (raw) => decodeWire(RotateEpochSchema, raw),
      );
      if (actual !== epoch) throw new RequestError("invalid_wire");
      await ring.sync();
      return actual;
    },
    async releaseReshare(groupId, recipient) {
      const key = recipient.publicKey();
      const rows = await ring.directory([key.userId]);
      const row = rows.find((candidate) => candidate.userId === key.userId && candidate.generation === key.generation);
      if (!row || !equalBytes(fromPgBytea(row.encryptionPublicKey), key.encryptionPublicRaw)) {
        throw new RequestError("identity_changed");
      }
      const wraps = await wrapEpochs(groupId, [key]);
      actorRpcVoid(
        await client.rpc("fulfill_reshare", {
          p_group_id: groupId,
          p_user_id: key.userId,
          p_generation: key.generation,
          p_wraps: wraps,
        }),
      );
      const pin = wrapPins.get(key.userId);
      if (!pin || key.generation >= pin.generation) {
        wrapPins.set(key.userId, { ...key, identityPublicRaw: fromPgBytea(row.identityPublicKey) });
      }
    },
    async joinByLink({ token: pathToken, linkKey }) {
      const { token, key } = await inviteLinkCredentials(pathToken, linkKey);
      const preview = actorRpcValue(
        await client.rpc("preview_invite_link", { p_token: token, p_preview_version: 1 }),
        decodeInvitePreview,
      );
      const ack = actorRpcValue(await client.rpc("join_via_link", { p_token: token }), decodeMutationAck);
      return adoptKeyring({ ack, preview, open: ({ groupId, ct }) => openInviteKeyring(groupId, key, ct) });
    },
    async claimGuest(credential) {
      const link = await claimLinkCredentials(credential);
      if (link === null) throw new RequestError("invalid_token");
      const { token, key } = link;
      const preview = await resolveActorClaim(client, token);
      if (preview.status !== "ready") {
        throw new RequestError(preview.status === "already_claimed" ? "already_claimed" : "invalid_token");
      }
      await openActorClaimPreview(preview, toBase64Url(key));
      const redeemed = await client.rpc("redeem_ledger_guest_claim", {
        p_token: token,
        p_shown_at_seq: preview.changedAtSeq,
      });
      const ack = actorRpcValue(redeemed, decodeMutationAck);
      return adoptKeyring({ ack, preview, open: ({ groupId, ct }) => openInviteKeyring(groupId, key, ct) });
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
      return wrapEpochs(groupId, await wrapRecipients(ids));
    },
    async sealLinkKeyring(groupId: string, key?: Uint8Array) {
      await ring.sync();
      const { sealed, linkKey } = await sealInviteKeyring(groupId, ring.allEpochs(groupId), key);
      return { sealed, linkKey: toBase64Url(linkKey) };
    },
    async sealInviteCapsule({ groupId, linkKey }: { groupId: string; linkKey: Uint8Array }) {
      if ((await readGroupLedgerMetadata(client, groupId)).profile === null) {
        // Direct messages carry no profile; the server refuses their links before it reads the capsule.
        await ring.sync();
        const { epoch } = ring.current(groupId);
        const ct = await sealInviteProfile({
          groupId,
          profileEpoch: epoch,
          profileRevision: 1,
          key: await importAeadKey(linkKey),
          value: { v: 1, name: "Conversa", avatar: { kind: "initials" } },
        });
        return { ct, epoch, revision: 1 };
      }
      const { wire, value } = await profileAtCurrentEpoch(groupId);
      const avatar: InviteProfileV1["avatar"] =
        value.avatar.kind === "photo"
          ? { kind: "photo", jpeg: toBase64Url(await openPhoto(groupId, wire.epoch, value.avatar.photoId)) }
          : value.avatar;
      const ct = await sealInviteProfile({
        groupId,
        profileEpoch: wire.epoch,
        profileRevision: wire.revision,
        key: await importAeadKey(linkKey),
        value: { v: 1, name: value.name, avatar },
      });
      return { ct, epoch: wire.epoch, revision: wire.revision };
    },
    async sealRoomKey({ roomId, groupId }: { roomId: string; groupId?: string }) {
      const roomKey = generateSymmetricKeyBytes();
      const ownerKeyCt = await sealRoomOwnerKey({
        roomId,
        hostUserId: userId,
        roomKey,
        ownerKey: account.selfDataKey,
      });
      let groupRoomKey: { epoch: number; ct: Uint8Array } | null = null;
      if (groupId !== undefined) {
        await ring.sync();
        const epochs = ring.allEpochs(groupId);
        const current = epochs[epochs.length - 1];
        groupRoomKey = {
          epoch: current.epoch,
          ct: await sealRoomGroupKey({
            roomId,
            groupId,
            epoch: current.epoch,
            roomKey,
            epochKey: await importAeadKey(current.key),
          }),
        };
      }
      return { roomKey, ownerKeyCt, groupRoomKey };
    },
    async openRoomKey(roomId: string) {
      const wrap = actorRpcValue(
        await client.rpc("get_assignment_room_key", { p_room_id: roomId }),
        decodeLedgerRoomKey,
      );
      if (wrap.kind === "owner") {
        return openRoomOwnerKey({
          roomId,
          hostUserId: userId,
          ownerKey: account.selfDataKey,
          ct: fromPgBytea(wrap.ct),
        });
      }
      await ring.sync();
      const epochKey = await ring.epochKey(wrap.groupId, wrap.epoch);
      if (epochKey === null) throw new RequestError("group_locked");
      return openRoomGroupKey({ roomId, groupId: wrap.groupId, epoch: wrap.epoch, epochKey, ct: fromPgBytea(wrap.ct) });
    },
    async putOwnPix(pix) {
      const ct = await sealOwnPix({ ...account, userId }, pix);
      actorRpcVoid(await client.rpc("put_my_pix", { p_ct: toPgBytea(ct), p_account_generation: account.generation }));
      ownPixCt = ct;
    },
    async putGroupPix(groupId, pix) {
      if (ownPixCt === null) throw new Error("putGroupPix needs putOwnPix first");
      await ring.sync();
      const { epoch, key } = ring.current(groupId);
      const ct = await sealGroupPix({ groupId, userId, epoch, key, pix });
      actorRpcVoid(
        await client.rpc("put_group_pix", {
          p_group_id: groupId,
          p_epoch: epoch,
          p_ct: toPgBytea(ct),
          p_own_ct: toPgBytea(ownPixCt),
        }),
      );
    },
    async groupPix(groupId, payeeId) {
      const row = actorRpcValue(
        await client.rpc("get_group_pix", { p_group_id: groupId, p_user_id: payeeId }),
        decodeGroupPix,
      );
      if (row === null) return null;
      await ring.sync();
      const key = await ring.epochKey(groupId, row.epoch);
      if (key === null) throw new RequestError("group_locked");
      return openGroupPix({ groupId, userId: payeeId, epoch: row.epoch, key, ct: fromPgBytea(row.ct) });
    },
    async prepareRoomFinalize({ view, roomKey, payers, groupGuests }) {
      const roomId = view.room.id;
      const routes = actorRpcValue(
        await client.rpc("get_room_finalization_participants", {
          p_room_id: roomId,
          p_expected_revision: view.room.revision,
        }),
        decodeRoomFinalizationParticipants,
      );
      const plan = planRoomFinalize(view, routes, payers, groupGuests);
      const target = view.groupTarget;
      const groupId = target.kind === "existing" ? target.groupId : crypto.randomUUID();
      const self = { userId, generation: account.generation, encryptionPublicRaw: account.encryptionPublicRaw };
      const minted = target.kind === "new" ? await ring.mint({ groupId, epoch: 1, recipients: [self] }) : null;
      if (minted === null) await ring.sync();
      const epochs = minted === null ? ring.allEpochs(groupId) : [{ epoch: 1, key: minted.raw }];
      const members =
        minted === null
          ? actorRpcValue(
              await client.rpc("get_group_keyring_state", { p_group_id: groupId }),
              decodeGroupKeyringState,
            ).members.map((member) => member.userId)
          : [userId];
      const epoch = epochs.length;
      const { money, content, bindings } = plan;
      const sealed = await sealExpenseVersion({
        metadata: {
          kind: "expense_version",
          groupId,
          expenseId: roomId,
          seq: 0,
          versionNo: 1,
          authorId: userId,
          authorGeneration: account.generation,
          epoch,
          schemaVersion: 1,
          lifecycle: "active",
          participantUserIds: money.participants.flatMap((p) => (p.kind === "user" ? [p.userId] : [])).sort(),
          guestIds: money.participants.flatMap((p) => (p.kind === "guest" ? [p.guestId] : [])).sort(),
          createdAt: new Date().toISOString(),
        },
        money,
        content,
        epochKey: await importAeadKey(epochs[epoch - 1].key),
        signingKey: account.signingKey,
        prevHash: new Uint8Array(32),
      });
      const billCt = await sealRoomBill({
        roomId,
        key: await importAeadKey(roomKey),
        bill: plan.bill,
        participantIndexes: plan.participantIndexes,
      });
      const ledger = { ...expenseVersionArgs(sealed, { clientId: roomId }), p_room_bill_ct: toPgBytea(billCt) };
      const invitees = bindings.flatMap(({ kind, participantId }) =>
        kind === "user" && !members.includes(participantId) ? [participantId] : [],
      );
      const guestKeyring = bindings.some(({ kind }) => kind === "guest")
        ? { epoch, ct: toPgBytea(await sealRoomGuestKeyring({ roomId, groupId, roomKey, epochs })) }
        : null;
      const newGroup =
        target.kind === "new" && minted !== null
          ? {
              profileCt: toPgBytea(
                await sealCreationProfile({
                  groupId,
                  key: await importAeadKey(minted.raw),
                  name: target.name,
                }),
              ),
              roomKey: {
                epoch: 1,
                ct: toPgBytea(
                  await sealRoomGroupKey({
                    roomId,
                    groupId,
                    epoch: 1,
                    roomKey,
                    epochKey: await importAeadKey(minted.raw),
                  }),
                ),
              },
            }
          : null;
      const args: RoomFinalizeArgs = {
        p_room_id: roomId,
        p_expected_revision: view.room.revision,
        p_ledger: ledger,
        p_group_keyring:
          minted === null
            ? null
            : {
                groupId,
                wraps: minted.wraps,
                creatorGeneration: minted.proof.creatorGeneration,
                commitment: toPgBytea(minted.proof.commitment),
                signature: toPgBytea(minted.proof.signature),
              },
        p_invitee_wraps: await sealActorWraps({ groupId, recipients: await wrapRecipients(invitees), epochs }),
        p_guest_keyring: guestKeyring,
        p_bindings: bindings,
        ...(newGroup === null
          ? {}
          : {
              p_new_group_profile_ct: newGroup.profileCt,
              p_new_group_room_key: newGroup.roomKey,
            }),
      };
      return {
        ...plan,
        ledger,
        guestKeyring,
        args,
        groupId,
        send: async () =>
          actorRpcValue(await client.rpc("finalize_assignment_room", args), decodeFinalizeSealedRoomResult),
      };
    },
    prepareRoomVersion: ({ roomId, roomKey, bill, participantIndexes, write }) =>
      writer.expense(write, async (args) => {
        const billCt = await sealRoomBill({
          roomId,
          key: await importAeadKey(roomKey),
          participantIndexes,
          bill: { ...bill, versionNo: args.p_version_no, status: args.p_lifecycle },
        });
        return actorRpcValue(
          await client.rpc("append_room_expense_version", {
            p_room_id: roomId,
            p_version: args,
            p_room_bill_ct: toPgBytea(billCt),
          }),
          decodeExpenseAppendAck,
        );
      }),
    async roomLedgerCompletion({ roomId, memberToken }) {
      return actorRpcValue(
        await client.rpc("get_assignment_room_ledger_completion", {
          p_room_id: roomId,
          p_completion_version: 2,
          ...(memberToken === undefined ? {} : { p_member_token: memberToken }),
        }),
        decodeRoomLedgerCompletion,
      );
    },
    async redeemRoomLedgerGuest({ roomId, memberToken, roomKey, shownAtSeq }) {
      // A refused read leaves 0, so the redeem answers with its own refusal.
      const { data } = await client.rpc("get_assignment_room_ledger_completion", {
        p_room_id: roomId,
        p_completion_version: 2,
        p_member_token: memberToken,
      });
      const shown = data === null ? null : actorRpcValue({ data, error: null }, decodeRoomLedgerCompletion);
      const { ack, keyring } = actorRpcValue(
        await client.rpc("redeem_assignment_room_ledger_guest", {
          p_room_id: roomId,
          p_member_token: memberToken,
          p_shown_at_seq: shownAtSeq ?? shown?.guestBills?.changedAtSeq ?? 0,
        }),
        decodeRoomLedgerGuestRedeem,
      );
      if (keyring === null) return ack;
      return adoptKeyring({
        ack,
        preview: keyring,
        open: (sealed) => openRoomGuestKeyring({ ...sealed, roomId, roomKey }),
      });
    },
  };
}

/**
 * The create_invite_link arguments for an owner's link. The keyring and the profile preview are
 * sealed under the link key, which only the link carries. Without `key` these are what installed
 * apps still send; a short link gives the key its secret makes and adds `p_token`.
 */
export async function inviteLinkArgs(
  owner: E2eeActor,
  groupId: string,
  options: { expiresAt?: string; maxUses?: number; key?: Uint8Array } = {},
) {
  const { sealed, linkKey } = await owner.sealLinkKeyring(groupId, options.key);
  const capsule = await owner.sealInviteCapsule({ groupId, linkKey: fromBase64Url(linkKey) });
  return {
    linkKey,
    args: {
      p_group_id: groupId,
      p_sealed_keyring: toPgBytea(sealed),
      p_profile_preview_ct: toPgBytea(capsule.ct),
      p_profile_epoch: capsule.epoch,
      p_profile_revision: capsule.revision,
      p_expires_at: options.expiresAt,
      p_max_uses: options.maxUses,
    },
  };
}
