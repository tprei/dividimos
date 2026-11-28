import type { ValidationResult } from "@/lib/expense-money";
import {
  decodeChatLastMessage,
  decodeGroup,
  decodeGroupMember,
  decodeMe,
  decodeUserProfile,
  type Path,
} from "@/lib/ledger/decode";
import type {
  GroupAvatar,
  GroupLedgerMetadata,
  LedgerBootstrap,
  UserProfile,
  WireIssue,
} from "@/types/ledger";
import {
  arrayOf,
  exactKeys,
  fail,
  id,
  isRecord,
  nullableStr,
  ok,
  oneOf,
  str,
} from "@/lib/ledger/decode-expense";

const GROUP_AVATAR_INITIALS_KEYS = ["kind"] as const;
const GROUP_AVATAR_EMOJI_KEYS = ["kind", "emoji"] as const;
const GROUP_AVATAR_PHOTO_KEYS = ["kind", "photoId"] as const;
const BOOTSTRAP_OVERVIEW_KEYS = ["me", "groups", "serverTime"] as const;
const GROUP_LEDGER_METADATA_KEYS = [
  "group", "dmCounterparty", "dmState", "members", "lastEventId", "unreadCount", "lastMessage",
  "lastActivityAt", "archivedAt", "financialHistorySharedAt", "formerMembers", "avatar",
] as const;
const DM_STATES = ["normal", "declined"] as const;
const GROUP_KINDS = ["initials", "emoji", "photo"] as const;

function nonnegativeSafeInteger(
  value: unknown,
  path: Path,
): ValidationResult<number, WireIssue> {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? ok(value)
    : fail(path);
}

function decodeAvatar(raw: unknown, path: Path): ValidationResult<GroupAvatar, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const kind = oneOf(raw.kind, GROUP_KINDS, [...path, "kind"]);
  if (!kind.ok) return kind;

  if (kind.value === "initials") {
    const keys = exactKeys(raw, GROUP_AVATAR_INITIALS_KEYS, path);
    return keys.ok ? ok({ kind: "initials" }) : keys;
  }
  if (kind.value === "emoji") {
    const keys = exactKeys(raw, GROUP_AVATAR_EMOJI_KEYS, path);
    if (!keys.ok) return keys;
    const emoji = str(raw.emoji, [...path, "emoji"]);
    return emoji.ok ? ok({ kind: "emoji", emoji: emoji.value }) : emoji;
  }

  const keys = exactKeys(raw, GROUP_AVATAR_PHOTO_KEYS, path);
  if (!keys.ok) return keys;
  const photoId = id(raw.photoId, [...path, "photoId"]);
  return photoId.ok ? ok({ kind: "photo", photoId: photoId.value }) : photoId;
}

export function decodeGroupLedgerMetadata(
  raw: unknown,
  path: Path = [],
): ValidationResult<GroupLedgerMetadata, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, GROUP_LEDGER_METADATA_KEYS, path);
  if (!keys.ok) return keys;
  const group = decodeGroup(raw.group, [...path, "group"]);
  if (!group.ok) return group;
  const cpPath = [...path, "dmCounterparty"];
  const dmCounterparty: ValidationResult<UserProfile | null, WireIssue> = raw.dmCounterparty === null
    ? ok(null)
    : group.value.kind === "dm" ? decodeUserProfile(raw.dmCounterparty, cpPath) : fail(cpPath);
  if (!dmCounterparty.ok) return dmCounterparty;
  const dmState = oneOf(raw.dmState, DM_STATES, [...path, "dmState"]);
  if (!dmState.ok) return dmState;
  const members = arrayOf(raw.members, [...path, "members"], decodeGroupMember);
  if (!members.ok) return members;
  const lastEventId = nonnegativeSafeInteger(raw.lastEventId, [...path, "lastEventId"]);
  if (!lastEventId.ok) return lastEventId;
  const unreadCount = nonnegativeSafeInteger(raw.unreadCount, [...path, "unreadCount"]);
  if (!unreadCount.ok) return unreadCount;
  const lastMessage = raw.lastMessage === null
    ? ok(null) : decodeChatLastMessage(raw.lastMessage, [...path, "lastMessage"]);
  if (!lastMessage.ok) return lastMessage;
  const lastActivityAt = nullableStr(raw.lastActivityAt, [...path, "lastActivityAt"]);
  if (!lastActivityAt.ok) return lastActivityAt;
  const archivedAt = nullableStr(raw.archivedAt, [...path, "archivedAt"]);
  if (!archivedAt.ok) return archivedAt;
  const financialHistorySharedAt = nullableStr(raw.financialHistorySharedAt, [...path, "financialHistorySharedAt"]);
  if (!financialHistorySharedAt.ok) return financialHistorySharedAt;
  const formerMembers = arrayOf(raw.formerMembers, [...path, "formerMembers"], decodeUserProfile);
  if (!formerMembers.ok) return formerMembers;
  const avatar = decodeAvatar(raw.avatar, [...path, "avatar"]);
  if (!avatar.ok) return avatar;
  return ok({
    group: group.value,
    dmCounterparty: dmCounterparty.value,
    dmState: dmState.value,
    members: members.value,
    lastEventId: lastEventId.value,
    unreadCount: unreadCount.value,
    lastMessage: lastMessage.value,
    lastActivityAt: lastActivityAt.value,
    archivedAt: archivedAt.value,
    financialHistorySharedAt: financialHistorySharedAt.value,
    formerMembers: formerMembers.value,
    avatar: avatar.value,
  });
}

export function decodeLedgerBootstrap(raw: unknown, path: Path = []): ValidationResult<LedgerBootstrap, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, BOOTSTRAP_OVERVIEW_KEYS, path);
  if (!keys.ok) return keys;
  const me = decodeMe(raw.me, [...path, "me"]);
  if (!me.ok) return me;
  const groups = arrayOf(raw.groups, [...path, "groups"], decodeGroupLedgerMetadata);
  if (!groups.ok) return groups;
  const serverTime = str(raw.serverTime, [...path, "serverTime"]);
  return serverTime.ok
    ? ok({ me: me.value, groups: groups.value, serverTime: serverTime.value })
    : serverTime;
}
