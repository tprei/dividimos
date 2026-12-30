import { fromPgBytea, toPgBytea } from "@/shared/kernel/bytes";
import { sealChat, type ChatEnvelope } from "@/groups/infrastructure/message-format";
import { type ChatScope } from "@/groups/domain/message";
import { openSealedChatRow, type OpenedChatMessage, type SealedChatRow } from "@/groups/infrastructure/message-wire";
import { RequestError } from "@/shared/kernel/request-error";
import type { Database } from "@/shared/backend/database";
import { createActorKeyring, type ActorPublicKey } from "./e2ee-actor-keyring";
import { openActorAccount, type ActorAccountOpenings, type ActorSession } from "./e2ee-actor-rpc";

export type SealedChatSendArgs = Extract<
  Database["public"]["Functions"]["send_message"],
  { Args: { p_ct: string } }
>["Args"];

export type SealedActorChat = {
  envelope: ChatEnvelope;
  args: SealedChatSendArgs;
};

export type ActorChat = {
  readonly userId: string;
  publicKey(): ActorPublicKey;
  seal(input: { groupId: string; text: string; clientId?: string; epoch?: number }): Promise<SealedActorChat>;
  open(row: SealedChatRow): Promise<OpenedChatMessage>;
};

export async function openActorChat(session: ActorSession, openings: ActorAccountOpenings): Promise<ActorChat> {
  const account = await openActorAccount(session, openings);
  const ring = createActorKeyring(session, account);
  return {
    userId: session.userId,
    publicKey: () => ({
      userId: session.userId,
      generation: account.generation,
      encryptionPublicRaw: account.encryptionPublicRaw.slice(),
    }),
    async seal({ groupId, text, clientId, epoch }) {
      await ring.sync();
      const at = epoch ?? ring.current(groupId).epoch;
      const key = await ring.epochKey(groupId, at);
      if (key === null) throw new RequestError("group_locked");
      const scope: ChatScope = {
        groupId,
        clientId: clientId ?? crypto.randomUUID(),
        senderId: session.userId,
        senderGeneration: account.generation,
        epoch: at,
      };
      const envelope = await sealChat({ scope, key, signingKey: account.signingKey, text });
      return {
        envelope,
        args: {
          p_client_id: scope.clientId,
          p_group_id: scope.groupId,
          p_epoch: scope.epoch,
          p_sender_generation: scope.senderGeneration,
          p_ct: toPgBytea(envelope.ct),
          p_commitment: toPgBytea(envelope.commitment),
          p_signature: toPgBytea(envelope.signature),
        },
      };
    },
    async open(row) {
      if (row.erased) return openSealedChatRow(row);
      await ring.sync();
      const key = await ring.epochKey(row.groupId, row.epoch);
      if (key === null) throw new RequestError("group_locked");
      const rows = await ring.directory([row.senderId]);
      const author = rows.find(
        (candidate) => candidate.userId === row.senderId && candidate.generation === row.senderGeneration,
      );
      if (author === undefined) throw new RequestError("invalid_wire");
      return openSealedChatRow(row, key, fromPgBytea(author.identityPublicKey));
    },
  };
}
