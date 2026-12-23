import { chatMessageText } from "@/lib/chat-copy";
import { debtRowsForGroup } from "@/lib/ledger/debt-rows";
import { groupArchiveAction, type GroupArchiveAction } from "@/lib/group-lifecycle";
import type { ChatLastMessage, GroupSnapshot, MemberStatus, UserProfile } from "@/types/ledger";

export type BalanceFilter = "all" | "owes" | "owed" | "none";

export interface ConversationRowData {
  groupId: string;
  kind: "dm" | "group";
  title: string;
  avatarName: string;
  avatarUrl: string | null;
  avatarIsBot: boolean;
  /** The other person in a direct conversation; sets the avatar color. */
  avatarUserId: string | null;
  href: string;
  preview: string | null;
  previewIsMine: boolean;
  speaker: UserProfile | null;
  lastMessageAt: string | null;
  unreadCount: number;
  /** Null while the group's money is not ready; never a guessed zero. */
  netCents: number | null;
  statusLine: string | null;
  archiveAction: GroupArchiveAction | null;
  viewerAccepted: boolean;
}

function dmInviteStatusLine(
  myStatus: MemberStatus | undefined,
  counterpartyStatus: MemberStatus,
): string | null {
  if (myStatus === "invited") return "Convite para conversar";
  if (counterpartyStatus === "invited") return "Aguardando aceitar o convite";
  return null;
}

function conversationListPreview(lastMessage: ChatLastMessage | null, empty: string | null): string | null {
  return lastMessage === null ? empty : chatMessageText(lastMessage);
}

function netCentsForGroup(snapshot: GroupSnapshot, meId: string): number {
  return debtRowsForGroup(snapshot, meId).reduce(
    (sum, row) => sum + (row.direction === "owed" ? row.amountCents : -row.amountCents),
    0,
  );
}

export function conversationRow(
  snapshot: GroupSnapshot,
  meId: string,
  moneyReady: boolean,
): ConversationRowData | null {
  const netCents = moneyReady ? netCentsForGroup(snapshot, meId) : null;
  const isDm = snapshot.group.kind === "dm";
  const viewerAccepted = snapshot.members.some(
    (member) => member.userId === meId && member.status === "accepted",
  );

  if (isDm) {
    const counterpartyMember = snapshot.members.find((member) => member.userId !== meId);
    const profile = counterpartyMember?.user ?? snapshot.dmCounterparty;
    if (!profile) return null;

    const myStatus = snapshot.members.find((member) => member.userId === meId)?.status;
    const statusLine = counterpartyMember
      ? dmInviteStatusLine(myStatus, counterpartyMember.status)
      : null;
    const lastMessage = statusLine ? null : snapshot.lastMessage;

    return {
      groupId: snapshot.group.id,
      kind: "dm",
      title: profile.name,
      avatarName: profile.name,
      avatarUrl: profile.avatarUrl,
      avatarIsBot: profile.isBot,
      avatarUserId: profile.id,
      href:
        snapshot.dmState === "declined"
          ? `/app/conversations/${profile.id}?groupId=${snapshot.group.id}`
          : `/app/conversations/${profile.id}`,
      preview: conversationListPreview(lastMessage, null),
      previewIsMine: lastMessage?.senderId === meId,
      speaker: lastMessage?.sender ?? null,
      lastMessageAt: lastMessage?.createdAt ?? null,
      unreadCount: statusLine ? 0 : snapshot.unreadCount,
      netCents,
      statusLine,
      archiveAction: groupArchiveAction(snapshot, meId),
      viewerAccepted,
    };
  }

  const myStatus = snapshot.members.find((member) => member.userId === meId)?.status;
  if (myStatus !== "accepted") return null;

  const lastMessage = snapshot.lastMessage;
  return {
    groupId: snapshot.group.id,
    kind: "group",
    title: snapshot.group.name,
    avatarName: snapshot.group.name,
    avatarUrl: null,
    avatarIsBot: false,
    avatarUserId: null,
    href: `/app/groups/${snapshot.group.id}/chat`,
    preview: conversationListPreview(lastMessage, "Sem mensagens"),
    previewIsMine: lastMessage?.senderId === meId,
    speaker: lastMessage?.sender ?? null,
    lastMessageAt: lastMessage?.createdAt ?? null,
    unreadCount: snapshot.unreadCount,
    netCents,
    statusLine: null,
    archiveAction: groupArchiveAction(snapshot, meId),
    viewerAccepted,
  };
}

export function matchesFilter(filter: BalanceFilter, netCents: number | null): boolean {
  if (filter === "all") return true;
  if (netCents === null) return false;
  if (filter === "owes") return netCents < 0;
  if (filter === "owed") return netCents > 0;
  return netCents === 0;
}

export function matchesQuery(query: string, row: ConversationRowData): boolean {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  if (!normalizedQuery) return true;
  return row.title.toLocaleLowerCase().includes(normalizedQuery);
}
