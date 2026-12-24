import { toPgBytea } from "@/shared/kernel/bytes";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import { buildFactPayloads } from "@/ledger/domain/build-facts";
import { useAppStore } from "@/store/app-store";
import type { ExpenseHeader, ExpensePayload } from "@/ledger/domain/expense-record";
import { rpc } from "@/shared/backend/rpc";
import { getAuthGeneration } from "@/shared/backend/session";
import { createExpense, type ExpenseMutationAck } from "./save-expense";
import { RequestError } from "@/shared/kernel/request-error";
import { decodeGroupKeyringState } from "@/keys/infrastructure/keyring-wire";
import { newGroupKeyring, type PendingGroupKeyring } from "@/keys/application/rotate-group-key";
import { loadGroupKeys } from "@/keys/application/load-group-keys";
import { decodeLedgerSince } from "@/ledger/infrastructure/ledger-wire";
import { RECEIPT_ACCESS_KEY } from "./append-expense";
import { notify } from "@/notifications/application/announce-event";
import { readSealedGroupMetadata } from "@/groups/infrastructure/group-rpc";
import { openGroupProfileWire, sealCreationProfile } from "@/groups/application/group-profile";

/** Minted once per save intent and kept with the draft, so every retry names the same group and expense. */
export type FirstExpenseDraft = {
  groupId: string;
  clientId: string;
  ownerId: string;
  groupName: string;
  memberIds: string[];
};

const MAX_GROUP_INVITEES = 50;

function assertSession(auth: number): void {
  if (getAuthGeneration() !== auth) throw new RequestError("unauthenticated");
}

/** Everything that would refuse the expense once its group exists, checked before the group is created. */
function assertFirstExpense(input: { draft: FirstExpenseDraft; header: ExpenseHeader; payload: ExpensePayload }): void {
  const { draft, header, payload } = input;
  const me = useAppStore.getState().me;
  if (me === null) throw new RequestError("unauthenticated");
  if (me.id !== draft.ownerId || draft.memberIds.length > MAX_GROUP_INVITEES) throw new RequestError("invalid_argument");
  const receipt = header.receiptAccessKey ?? null;
  if (receipt !== null && !RECEIPT_ACCESS_KEY.test(receipt)) throw new RequestError("invalid_argument");
  const built = buildFactPayloads({ header, payload, assignmentRoomId: null, mintGuestId: () => crypto.randomUUID() });
  if (!built.ok) throw new RequestError("invalid_payload", { cause: built.issue });
  const scope = new Set([draft.ownerId, ...draft.memberIds]);
  const userIds = built.value.money.participants.flatMap((participant) =>
    participant.kind === "user" ? [participant.userId] : []);
  if (!userIds.includes(draft.ownerId)) throw new RequestError("creator_not_participant");
  if (userIds.some((userId) => !scope.has(userId))) throw new RequestError("participant_not_member");
}

type PendingFirstGroup = { auth: number; keyring: PendingGroupKeyring; profileCt: Uint8Array };

const pendingFirstGroups = new WeakMap<FirstExpenseDraft, PendingFirstGroup>();

async function pendingFirstGroup(draft: FirstExpenseDraft, auth: number): Promise<PendingFirstGroup> {
  const held = pendingFirstGroups.get(draft);
  if (held?.auth === auth) return held;
  const keyring = await newGroupKeyring({ groupId: draft.groupId, memberIds: draft.memberIds });
  const profileCt = await sealCreationProfile({
    groupId: draft.groupId,
    key: await keyring.encryptionKey(),
    name: draft.groupName,
  });
  const pending = { auth, keyring, profileCt };
  pendingFirstGroups.set(draft, pending);
  return pending;
}

async function adoptDraftGroup(input: { draft: FirstExpenseDraft; refusal: RequestError; auth: number }): Promise<void> {
  const { draft, refusal, auth } = input;
  const [meta, page, state] = await Promise.all([
    readSealedGroupMetadata(draft.groupId),
    rpc("get_ledger_since", { p_group_id: draft.groupId, p_after_seq: 0 }, decodeLedgerSince),
    rpc("get_group_keyring_state", { p_group_id: draft.groupId }, decodeGroupKeyringState),
  ]).catch(() => {
    throw refusal;
  });
  assertSession(auth);
  const memberships = page.facts.flatMap((fact) => (fact.kind === "membership" ? [fact] : []));
  const [opened] = memberships;
  const invited = memberships
    .filter(({ change, createdAt }) => change === "invited" && createdAt === opened?.createdAt)
    .map(({ userId }) => userId)
    .sort();
  const intended = [...new Set(draft.memberIds)].filter((userId) => userId !== draft.ownerId).sort();
  const sameIntent =
    meta.group.kind === "group" &&
    meta.group.creatorId === draft.ownerId &&
    opened?.userId === draft.ownerId &&
    opened.change === "accepted" &&
    invited.join(",") === intended.join(",") &&
    state.epochs.some(({ epoch, creatorId }) => epoch === 1 && creatorId === draft.ownerId);
  if (!sameIntent || meta.profile === null) throw refusal;
  await loadGroupKeys();
  const profile = await openGroupProfileWire(draft.groupId, meta.profile).catch(() => null);
  if (profile?.name !== draft.groupName.trim()) throw refusal;
}

async function createDraftGroup(draft: FirstExpenseDraft, auth: number): Promise<void> {
  const pending = await pendingFirstGroup(draft, auth);
  assertSession(auth);
  let eventId: number | null;
  try {
    ({ eventId } = await rpc("create_group", {
      p_group_id: draft.groupId,
      p_profile_ct: toPgBytea(pending.profileCt),
      p_member_ids: draft.memberIds,
      p_wraps: pending.keyring.wraps,
      p_commitment: toPgBytea(pending.keyring.proof.commitment),
      p_signature: toPgBytea(pending.keyring.proof.signature),
      p_creator_generation: pending.keyring.proof.creatorGeneration,
    }, decodeMutationAck));
  } catch (error) {
    if (!(error instanceof RequestError) || error.code !== "invalid_argument") throw error;
    pendingFirstGroups.delete(draft);
    await adoptDraftGroup({ draft, refusal: error, auth });
    return;
  }
  assertSession(auth);
  await pending.keyring.commit();
  pendingFirstGroups.delete(draft);
  notify(eventId);
}

/**
 * Creates the draft's group with a proven epoch 1 and then saves its first
 * expense through the ordinary append. Once the group exists, a failed save
 * leaves it in place and reports that the expense can be saved again there.
 */
export async function createExpenseWithGroup(input: {
  draft: FirstExpenseDraft;
  header: ExpenseHeader;
  payload: ExpensePayload;
}): Promise<ExpenseMutationAck> {
  const { draft, header, payload } = input;
  const auth = getAuthGeneration();
  assertFirstExpense(input);
  await createDraftGroup(draft, auth);
  try {
    return await createExpense({ groupId: draft.groupId, clientId: draft.clientId, header, payload });
  } catch (error) {
    if (getAuthGeneration() !== auth) throw error;
    throw new RequestError("group_created_expense_failed", { cause: error });
  }
}
