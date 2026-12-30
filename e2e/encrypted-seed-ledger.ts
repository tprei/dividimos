import type { SupabaseClient } from "@supabase/supabase-js";
import { importAeadKey } from "../src/keys/infrastructure/encryption";
import { toPgBytea } from "../src/shared/kernel/bytes";
import type { PixVaultV1 } from "../src/settlements/domain/pix-key";
import { decodeMutationAck } from "../src/ledger/infrastructure/mutation-ack-wire";
import { decodeInviteLink } from "../src/groups/infrastructure/invite-wire";
import { decodeSealedChatRow, type SealedChatRow } from "../src/groups/infrastructure/message-wire";
import { expenseDetailOf, type LedgerVersionRow } from "../src/ledger/domain/ledger-views";
import { decodeGroupKeyringState } from "../src/keys/infrastructure/keyring-wire";
import type { ExpenseAppendAck, SettlementAppendAck } from "../src/ledger/infrastructure/append-wire";
import { ledgerProfiles } from "../src/groups/domain/group-view";
import { decodeLedgerExpenseContext } from "../src/ledger/infrastructure/ledger-wire";
import type { AppendNewExpenseInput, AppendSettlementInput } from "../src/ledger/application/write-inputs";
import { sealCreationProfile } from "../src/groups/application/group-profile";
import { inviteCode } from "../src/groups/domain/invite-link-key";
import { credentialsFromGuestSecret, credentialsFromInviteSecret, newInviteSecret } from "../src/keys/infrastructure/invite-secret";
import {
  inviteLinkArgs,
  openE2eeActor,
  type ActorProjection,
  type E2eeActor,
  type RoomVersionInput,
} from "../src/test/e2ee-actor";
import { openActorChat, type ActorChat } from "../src/test/e2ee-actor-chat";
import { prepareActorClaim } from "../src/test/e2ee-actor-claim";
import { deriveTestActorGenerationKeys } from "../src/test/e2ee-actor-keys";
import { epochProofArgs } from "../src/test/e2ee-actor-keyring";
import { actorRpcValue, openActorGroupMetadata } from "../src/test/e2ee-actor-rpc";
import type { Database } from "../src/shared/backend/database";
import type { ExpenseDetail } from "../src/ledger/domain/expense-record";

const SYNTHETIC_ACTOR_SEED = crypto.getRandomValues(new Uint8Array(32));
const PRIVATE_KEY_LENGTH = 32;

/**
 * Playwright's WebKit on Linux refuses to import a private key that starts with a zero byte, which Apple's WebKit
 * accepts (see e2e/webkit-crypto). The id decides the keys, so a synthetic account takes an id whose keys it can open.
 */
export async function syntheticUserId(): Promise<string> {
  for (;;) {
    const userId = crypto.randomUUID();
    const generations = await Promise.all(
      [1, 2].map((generation) => deriveTestActorGenerationKeys({ seed: SYNTHETIC_ACTOR_SEED, userId, generation })),
    );
    const privateKeys = generations.flatMap(({ identity, encryption }) => [identity.privatePkcs8, encryption.privatePkcs8]);
    if (privateKeys.every((pkcs8) => pkcs8.at(-PRIVATE_KEY_LENGTH) !== 0)) return userId;
  }
}

export class EncryptedSeedLedger {
  private readonly actors = new Map<string, Promise<E2eeActor>>();
  private readonly chats = new Map<string, Promise<ActorChat>>();
  private readonly pix = new Map<string, PixVaultV1>();

  constructor(private readonly authenticateAs: (userId: string) => SupabaseClient<Database>) {}

  open(userId: string): Promise<E2eeActor> {
    let actor = this.actors.get(userId);
    if (!actor) {
      actor = openE2eeActor({ client: this.authenticateAs(userId), userId, seed: SYNTHETIC_ACTOR_SEED });
      this.actors.set(userId, actor);
    }
    return actor;
  }

  actor(userId: string): Promise<E2eeActor> {
    const actor = this.actors.get(userId);
    if (!actor) throw new Error(`EncryptedSeedLedger: ${userId} has no onboarded actor`);
    return actor;
  }

  async register(userId: string, pix?: PixVaultV1) {
    const actor = await this.open(userId);
    if (pix !== undefined) {
      await actor.putOwnPix(pix);
      this.pix.set(userId, pix);
    }
    return actor.bundle();
  }

  clear(): void {
    this.actors.clear();
    this.chats.clear();
    this.pix.clear();
  }

  private chat(userId: string): Promise<ActorChat> {
    let chat = this.chats.get(userId);
    if (!chat) {
      chat = this.actor(userId).then((actor) => openActorChat({
        client: actor.client, userId, seed: SYNTHETIC_ACTOR_SEED, generation: actor.publicKey().generation,
      }, new Map()));
      this.chats.set(userId, chat);
    }
    return chat;
  }

  async sendChat(senderId: string, groupId: string, text: string): Promise<SealedChatRow> {
    const [actor, chat] = await Promise.all([this.actor(senderId), this.chat(senderId)]);
    const { args } = await chat.seal({ groupId, text });
    const row = actorRpcValue(await actor.client.rpc("send_message", args), decodeSealedChatRow);
    if (row.erased || row.groupId !== groupId || row.senderId !== senderId || row.clientId !== args.p_client_id ||
      row.epoch !== args.p_epoch || row.senderGeneration !== args.p_sender_generation || row.ct !== args.p_ct ||
      row.commitment !== args.p_commitment || row.signature !== args.p_signature) {
      throw new Error("EncryptedSeedLedger.sendChat: the stored row is not the signed envelope");
    }
    return row;
  }

  async publishPix(groupId: string, userIds: readonly string[]): Promise<void> {
    for (const id of userIds) {
      const pix = this.pix.get(id);
      if (pix !== undefined) await (await this.actor(id)).putGroupPix(groupId, pix);
    }
  }

  private async newKeyring(creator: E2eeActor, groupId: string, memberIds: readonly string[]) {
    const recipients = await Promise.all([...new Set([creator.userId, ...memberIds])].map(async (id) =>
      (await this.actor(id)).publicKey()));
    const { proof, wraps, raw } = await creator.prepareKeyring({ groupId, epoch: 1, recipients });
    return { raw, args: { p_group_id: groupId, p_wraps: wraps, ...epochProofArgs(proof) } };
  }

  async createGroup(creatorId: string, name: string, memberIds: string[]) {
    const creator = await this.actor(creatorId);
    const { raw, args } = await this.newKeyring(creator, crypto.randomUUID(), memberIds);
    const profileCt = await sealCreationProfile({ groupId: args.p_group_id, key: await importAeadKey(raw), name });
    return actorRpcValue(await creator.client.rpc("create_group", {
      ...args, p_profile_ct: toPgBytea(profileCt), p_member_ids: memberIds,
    }), decodeMutationAck);
  }

  async createDmGroup(creatorId: string, peerId: string) {
    const creator = await this.actor(creatorId);
    const { args } = await this.newKeyring(creator, crypto.randomUUID(), [peerId]);
    return actorRpcValue(await creator.client.rpc("get_or_create_dm", {
      ...args, p_user_id: peerId,
    }), decodeMutationAck);
  }

  async inviteMember(creatorId: string, groupId: string, userId: string): Promise<void> {
    const [creator, recipient] = await Promise.all([this.actor(creatorId), this.actor(userId)]);
    const wraps = await creator.wrapEpochs(groupId, [recipient.publicKey()]);
    actorRpcValue(await creator.client.rpc("invite_member", {
      p_group_id: groupId, p_user_id: userId, p_wraps: wraps,
    }), decodeMutationAck);
  }

  async createInviteLink(creatorId: string, groupId: string) {
    const actor = await this.actor(creatorId);
    const linkKey = newInviteSecret();
    const { token, key } = await credentialsFromInviteSecret(linkKey);
    const { args } = await inviteLinkArgs(actor, groupId, { key });
    actorRpcValue(await actor.client.rpc("create_invite_link", { ...args, p_token: token }), decodeInviteLink);
    return { token: inviteCode(token), linkKey };
  }

  async createGuestClaimToken(creatorId: string, groupId: string, guestId: string) {
    const actor = await this.actor(creatorId);
    const [state, { currentEpoch }] = await Promise.all([
      actor.sync(groupId),
      actor.client.rpc("get_group_keyring_state", { p_group_id: groupId })
        .then((result) => actorRpcValue(result, decodeGroupKeyringState)),
    ]);
    const expenseId = state.guestOwners.get(guestId);
    if (expenseId === undefined || currentEpoch === null) throw new Error("No verified guest claim scope");
    const { expense, current, participants } = await this.getExpense(creatorId, expenseId);
    const participant = participants.find((row) => row.guest?.id === guestId);
    if (expense.status !== "active" || !participant?.guest || participant.guest.claimedBy !== null) {
      throw new Error("No active guest to claim");
    }
    const linkKey = newInviteSecret();
    const pending = await prepareActorClaim(actor, {
      groupId, guestId, versionNo: current.versionNo, epoch: currentEpoch,
      preview: {
        displayName: participant.guest.displayName, expenseTitle: current.title, shareCents: participant.shareCents,
      },
    }, await credentialsFromGuestSecret(linkKey));
    const { token } = await pending.send();
    return { token, linkKey };
  }

  async createExpense(actorId: string, input: AppendNewExpenseInput) {
    return (await this.actor(actorId)).createExpense(input);
  }

  async rotateGroup(actorId: string, groupId: string): Promise<void> {
    await (await this.actor(actorId)).rotate(groupId);
  }

  async editRoomExpense(actorId: string, input: RoomVersionInput): Promise<ExpenseAppendAck> {
    const write = await (await this.actor(actorId)).prepareRoomVersion(input);
    return write.send();
  }

  async ledgerProjection(actorId: string, groupId: string): Promise<ActorProjection> {
    const actor = await this.actor(actorId);
    await actor.sync(groupId);
    return actor.projection(groupId);
  }

  async recordPayment(actorId: string, input: AppendSettlementInput): Promise<SettlementAppendAck> {
    return (await this.actor(actorId)).recordSettlement(input);
  }

  async assertSettlementAgreement(creatorId: string, groupId: string): Promise<void> {
    const creator = await this.actor(creatorId);
    const { members } = await creator.sync(groupId);
    const accepted = [...members].filter(([id, status]) => id !== creatorId && status === "accepted").map(([id]) => id);
    const expected = JSON.stringify(creator.projection(groupId));
    const projections = await Promise.all(accepted.map((id) => this.ledgerProjection(id, groupId)));
    if (projections.some((view) => JSON.stringify(view) !== expected)) throw new Error("Synthetic actors disagree after settling");
  }

  async getExpense(actorId: string, expenseId: string): Promise<ExpenseDetail> {
    const actor = await this.actor(actorId);
    const locator = actorRpcValue(await actor.client.rpc("get_ledger_expense_context", {
      p_expense_id: expenseId,
    }), decodeLedgerExpenseContext);
    const { groupId } = locator;
    const [state, history, meta] = await Promise.all([
      actor.sync(groupId), actor.history(expenseId), openActorGroupMetadata(actor, groupId),
    ]);
    const sequences = new Map(state.expenses.get(expenseId)?.versions.filter(({ valid }) => valid)
      .map(({ versionNo, seq }) => [versionNo, seq]));
    const versions = new Map<number, LedgerVersionRow>();
    for (const { seq, versionNo, authorId, createdAt, money } of history.versions) {
      if (money !== null && seq === sequences.get(versionNo)) versions.set(versionNo, { expenseId, versionNo, authorId, createdAt, money });
    }
    const detail = expenseDetailOf({ state, expenseId, contents: new Map([[expenseId, history.contents]]), meta: {
      group: meta.group, profiles: ledgerProfiles(meta),
      versions: new Map([[expenseId, versions]]),
      guestClaimLinkGenerations: new Map(locator.claimLinks.map(({ guestId, generation }) => [guestId, generation])),
    } });
    if (detail === null || !history.chainValid) throw new Error(`No verified detail for expense ${expenseId}`);
    return detail;
  }
}
