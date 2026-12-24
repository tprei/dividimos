import type { SealedLedgerBootstrap } from "@/groups/infrastructure/group-metadata-wire";
import {
  type OpenedGroupMetadata,
  type OpenedLedgerBootstrap,
  UNOPENED_GROUP_NAME,
} from "@/groups/domain/group-snapshot";
import type { GroupAvatar } from "@/groups/domain/group";
import { RequestError } from "@/shared/kernel/request-error";
import { openChatBootstrap, type ChatViewMetadata } from "./open-messages";
import { openGroupProfileWire } from "./group-profile";

/**
 * Opens the sealed profile into the identity the store shows. A direct message
 * has no profile: it takes its counterparty's name, or "Conversa" when unknown.
 * A profile that cannot open takes the fallback name, and `profileOpened` is false.
 */
export async function openGroupMetadata(
  groupId: string,
  meta: ChatViewMetadata,
): Promise<{ meta: OpenedGroupMetadata; profileOpened: boolean }> {
  const identity = await identityOf(groupId, meta);
  return {
    meta: {
      dmCounterparty: meta.dmCounterparty,
      dmState: meta.dmState,
      members: meta.members,
      lastEventId: meta.lastEventId,
      unreadCount: meta.unreadCount,
      lastMessage: meta.lastMessage,
      lastActivityAt: meta.lastActivityAt,
      archivedAt: meta.archivedAt,
      financialHistorySharedAt: meta.financialHistorySharedAt,
      formerMembers: meta.formerMembers,
      group: { ...meta.group, name: identity.name },
      overview: { avatar: identity.avatar },
    },
    profileOpened: identity.opened,
  };
}

async function identityOf(
  groupId: string,
  meta: ChatViewMetadata,
): Promise<{ name: string; avatar: GroupAvatar; opened: boolean }> {
  if (meta.profile === null) {
    return { name: meta.dmCounterparty?.name ?? "Conversa", avatar: { kind: "initials" }, opened: true };
  }
  try {
    const profile = await openGroupProfileWire(groupId, meta.profile);
    return { name: profile.name, avatar: profile.avatar, opened: true };
  } catch (error) {
    if (!(error instanceof RequestError)) throw error;
    // No epoch key, or ciphertext that does not open under it.
    if (error.code !== "group_locked" && error.code !== "invalid_payload") throw error;
    return { name: UNOPENED_GROUP_NAME, avatar: { kind: "initials" }, opened: false };
  }
}

/** The bootstrap with each group's sealed profile opened into the identity the store shows. */
export async function openLedgerBootstrap(wire: SealedLedgerBootstrap): Promise<OpenedLedgerBootstrap> {
  const chat = await openChatBootstrap(wire);
  const groups = await Promise.all(
    chat.groups.map(async (meta) => (await openGroupMetadata(meta.group.id, meta)).meta),
  );
  return { ...chat, groups };
}
