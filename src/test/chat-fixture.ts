import type { SupabaseClient } from "@supabase/supabase-js";
import { decodeSealedChatRow, type OpenedChatMessage, type SealedChatRow } from "@/groups/infrastructure/message-wire";
import {
  decodeSealedGroupLedgerMetadata,
  decodeSealedLedgerBootstrap,
  type SealedGroupLedgerMetadata,
  type SealedLedgerBootstrap,
} from "@/groups/infrastructure/group-metadata-wire";
import {
  decodeSealedLedgerConversation,
  type SealedLedgerConversation,
} from "@/conversations/infrastructure/conversation-wire";
import type { SealedConversationArgs } from "@/shared/backend/rpc";
import { RequestError } from "@/shared/kernel/request-error";
import type { PageCursor } from "@/shared/kernel/page";
import type { SealedActorChat, SealedChatSendArgs } from "./e2ee-actor-chat";
import { createKeyedGroup } from "./e2ee-actor-fixtures";
import { actorRpcValue, type ActorSession } from "./e2ee-actor-rpc";
import { createTestChatActor, type TestUser } from "./integration-helpers";

type ChatClient = ActorSession["client"];

/** What the server keeps of an erased message besides who sent it and when. */
export const TOMBSTONE = {
  erased: true,
  epoch: null,
  senderGeneration: null,
  ct: null,
  commitment: null,
  signature: null,
} as const;

export type FixtureMessageInput = { groupId: string; text: string; clientId?: string; epoch?: number };

export type FixturePage = { limit?: number; message?: PageCursor | null; event?: PageCursor | null };

export async function sealFixtureMessage(user: TestUser, input: FixtureMessageInput): Promise<SealedActorChat> {
  return (await createTestChatActor(user)).chat.seal(input);
}

export function invokeFixtureMessage(client: ChatClient, args: SealedChatSendArgs) {
  return client.rpc("send_message", args);
}

export async function sendSealedFixture(
  user: TestUser,
  { args }: Pick<SealedActorChat, "args">,
): Promise<SealedChatRow> {
  const { client } = await createTestChatActor(user);
  const row = actorRpcValue(await invokeFixtureMessage(client, args), decodeSealedChatRow);
  if (row.groupId !== args.p_group_id || row.clientId !== args.p_client_id || row.senderId !== user.id) {
    throw new RequestError("invalid_wire");
  }
  if (
    !row.erased &&
    (row.epoch !== args.p_epoch ||
      row.senderGeneration !== args.p_sender_generation ||
      row.ct !== args.p_ct ||
      row.commitment !== args.p_commitment ||
      row.signature !== args.p_signature)
  ) {
    throw new RequestError("invalid_wire");
  }
  return row;
}

export async function sendFixtureMessage(user: TestUser, input: FixtureMessageInput): Promise<SealedChatRow> {
  return sendSealedFixture(user, await sealFixtureMessage(user, input));
}

export async function openFixtureMessage(viewer: TestUser, row: SealedChatRow): Promise<OpenedChatMessage> {
  return (await createTestChatActor(viewer)).chat.open(row);
}

export async function deniedFixtureProbe(user: TestUser, deniedGroupId: string): Promise<SealedChatSendArgs> {
  const scratchId = await createKeyedGroup({ owner: user, accepted: [], name: "Rascunho" });
  const { args } = await sealFixtureMessage(user, { groupId: scratchId, text: "sonda de negação" });
  return { ...args, p_group_id: deniedGroupId, p_client_id: crypto.randomUUID() };
}

export function conversationArgs(
  groupId: string,
  { limit = 50, message = null, event = null }: FixturePage = {},
): SealedConversationArgs {
  return {
    p_group_id: groupId,
    p_message_before_created_at: message?.createdAt ?? null,
    p_message_before_id: message?.id ?? null,
    p_event_before_created_at: event?.createdAt ?? null,
    p_event_before_id: event === null ? null : Number(event.id),
    p_limit: limit,
    p_chat_version: 1,
  };
}

export function conversationRpc(client: SupabaseClient, args: SealedConversationArgs) {
  return client.rpc("get_ledger_conversation", args);
}

export async function readFixtureConversation(
  client: SupabaseClient,
  groupId: string,
  page?: FixturePage,
): Promise<SealedLedgerConversation> {
  return actorRpcValue(await conversationRpc(client, conversationArgs(groupId, page)), decodeSealedLedgerConversation);
}

export async function readFixtureMetadata(client: SupabaseClient, groupId: string): Promise<SealedGroupLedgerMetadata> {
  return actorRpcValue(
    await client.rpc("get_group_ledger_metadata", { p_group_id: groupId, p_chat_version: 1 }),
    decodeSealedGroupLedgerMetadata,
  );
}

export async function readFixtureBootstrap(client: SupabaseClient): Promise<SealedLedgerBootstrap> {
  return actorRpcValue(await client.rpc("bootstrap_ledger", { p_chat_version: 1 }), decodeSealedLedgerBootstrap);
}
