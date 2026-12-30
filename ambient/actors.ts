import { createClient } from "@supabase/supabase-js";
import { importAeadKey } from "../src/keys/infrastructure/encryption";
import { toPgBytea } from "../src/shared/kernel/bytes";
import { allocateEvenly } from "../src/shared/kernel/allocation";
import { decodeMutationAck } from "../src/ledger/infrastructure/mutation-ack-wire";
import type { GroupLedgerState } from "../src/ledger/domain/fold";
import type { LedgerFact } from "../src/test/ledger-model";
import type { AppendNewExpenseInput } from "../src/ledger/application/write-inputs";
import { sealCreationProfile } from "../src/groups/application/group-profile";
import { actorRpcValue, actorRpcVoid } from "../src/test/e2ee-actor-rpc";
import type { ActorProjection, E2eeActor } from "../src/test/e2ee-actor";
import { epochProofArgs } from "../src/test/e2ee-actor-keyring";
import { compareToModel } from "../src/test/walk-driver";
import type { Database } from "../src/shared/backend/database";
import type { AmbientEnv } from "./env";

export function botClient(env: AmbientEnv, accessToken: string) {
  return createClient<Database>(env.supabaseUrl, env.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
}

export async function createBotGroup(input: {
  groupId: string; name: string; actors: readonly E2eeActor[];
}): Promise<string> {
  const [creator, ...invitees] = input.actors;
  if (!creator) throw new Error("ambient: a bot group needs a creator");
  const { proof, wraps, raw } = await creator.prepareKeyring({
    groupId: input.groupId, epoch: 1, recipients: input.actors.map((actor) => actor.publicKey()),
  });
  const profileCt = await sealCreationProfile({ groupId: input.groupId, key: await importAeadKey(raw), name: input.name });
  const { groupId } = actorRpcValue(await creator.client.rpc("create_group", {
    p_group_id: input.groupId, p_profile_ct: toPgBytea(profileCt), p_member_ids: invitees.map((actor) => actor.userId),
    p_wraps: wraps, ...epochProofArgs(proof),
  }), decodeMutationAck);
  if (groupId !== input.groupId) throw new Error("ambient: wrong created group id");
  await Promise.all(invitees.map((actor) => acceptBotInvite(actor, groupId)));
  return groupId;
}

export async function acceptBotInvite(actor: E2eeActor, groupId: string): Promise<void> {
  actorRpcVoid(await actor.client.rpc("accept_invitation", { p_group_id: groupId }));
}

export async function archiveBotGroup(actor: E2eeActor, groupId: string): Promise<void> {
  actorRpcVoid(await actor.client.rpc("archive_group", { p_group_id: groupId }));
}

export function isVerified(state: GroupLedgerState): boolean {
  return [...state.expenses.values()].every((entry) => !entry.unsupported && entry.versions.every((version) => version.valid)) &&
    [...state.settlements.values()].every((entry) => entry.valid) &&
    [...state.voidVerdicts.values()].every((verdict) => verdict.ok);
}

export async function verifyActors(input: {
  groupId: string; actors: readonly E2eeActor[]; facts?: readonly LedgerFact[];
}): Promise<ActorProjection> {
  const [first, ...peers] = input.actors;
  if (!first) throw new Error("ambient: no actor to verify");
  const states = await Promise.all(input.actors.map((actor) => actor.sync(input.groupId)));
  if (!states.every(isVerified)) throw new Error(`ambient: invalid facts in ${input.groupId}`);
  const projection = first.projection(input.groupId);
  const json = JSON.stringify(projection);
  for (const actor of peers) {
    if (JSON.stringify(actor.projection(input.groupId)) !== json) {
      throw new Error(`ambient: actor ${actor.userId} disagrees in ${input.groupId}`);
    }
  }
  if (input.facts) {
    const mismatch = compareToModel(projection, input.facts);
    if (mismatch) throw new Error(`ambient: ${input.groupId} ${mismatch}`);
  }
  return projection;
}

export function botExpense(input: {
  groupId: string; participants: readonly string[]; title: string; totalCents: number;
}): AppendNewExpenseInput {
  const { groupId, participants, title, totalCents } = input;
  const shares = allocateEvenly(totalCents, participants.length);
  if (!shares.ok) throw new Error(`ambient: split failed: ${shares.issue.code}`);
  const expenseId = crypto.randomUUID();
  return {
    groupId, expenseId, clientId: expenseId, assignmentRoomId: null, receiptAccessKey: null,
    header: {
      title, totalCents, occurredOn: new Date().toISOString().slice(0, 10),
      expenseType: "single_amount", merchantName: null, serviceFeeBasisPoints: 0, fixedFeeCents: 0, discountCents: 0,
    },
    payload: {
      items: [], itemAssignments: null, shares: [...shares.value],
      participants: participants.map((userId) => ({ kind: "user", userId })),
      payers: [{ participantIndex: 0, amountCents: totalCents }],
    },
  };
}
