import type { ValidationResult } from "@/lib/expense-money";
import { decodeSealedChatRow, type SealedChatRow } from "@/lib/ledger/decode-chat";
import {
  decodeGroup,
  decodeGroupMember,
  decodeMe,
  decodeUserProfile,
  type Path,
} from "@/lib/ledger/decode";
import type {
  GroupLedgerMetadata,
  LedgerBootstrap,
  UserProfile,
  WireIssue,
} from "@/types/ledger";
import {
  arrayOf,
  exactKeys,
  fail,
  isRecord,
  nullableStr,
  ok,
  oneOf,
  str,
} from "@/lib/ledger/decode-expense";
import { decodeGroupProfileWire } from "@/lib/ledger/decode-group-profile";
import { decodeGroupSnapshot } from "@/lib/ledger/decode";
import type { Bootstrap, GroupAvatar, GroupOverviewData, GroupSnapshot, GroupSpending, GroupSpendingRow } from "@/types/ledger";
import { id } from "@/lib/ledger/decode-expense";

type MetadataWithLastMessage<Message> = Omit<GroupLedgerMetadata, "lastMessage"> & { lastMessage: Message | null };
type BootstrapWithGroups<Metadata> = Omit<LedgerBootstrap, "groups"> & { groups: Metadata[] };

export type SealedGroupLedgerMetadata = MetadataWithLastMessage<SealedChatRow>;
export type SealedLedgerBootstrap = BootstrapWithGroups<SealedGroupLedgerMetadata>;

const BOOTSTRAP_OVERVIEW_KEYS = ["me", "groups", "serverTime"] as const;
const GROUP_LEDGER_METADATA_KEYS = [
  "group", "dmCounterparty", "dmState", "members", "lastEventId", "unreadCount", "lastMessage",
  "lastActivityAt", "archivedAt", "financialHistorySharedAt", "formerMembers", "profile",
] as const;
const DM_STATES = ["normal", "declined"] as const;

function nonnegativeSafeInteger(
  value: unknown,
  path: Path,
): ValidationResult<number, WireIssue> {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? ok(value)
    : fail(path);
}

function decodeMetadata<Message>(
  raw: unknown,
  path: Path,
  decodeLastMessage: (raw: unknown, path: Path, groupId: string) => ValidationResult<Message, WireIssue>,
): ValidationResult<MetadataWithLastMessage<Message>, WireIssue> {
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
    ? ok(null) : decodeLastMessage(raw.lastMessage, [...path, "lastMessage"], group.value.id);
  if (!lastMessage.ok) return lastMessage;
  const lastActivityAt = nullableStr(raw.lastActivityAt, [...path, "lastActivityAt"]);
  if (!lastActivityAt.ok) return lastActivityAt;
  const archivedAt = nullableStr(raw.archivedAt, [...path, "archivedAt"]);
  if (!archivedAt.ok) return archivedAt;
  const financialHistorySharedAt = nullableStr(raw.financialHistorySharedAt, [...path, "financialHistorySharedAt"]);
  if (!financialHistorySharedAt.ok) return financialHistorySharedAt;
  const formerMembers = arrayOf(raw.formerMembers, [...path, "formerMembers"], decodeUserProfile);
  if (!formerMembers.ok) return formerMembers;
  const profile = decodeGroupProfileWire(raw.profile, [...path, "profile"]);
  if (!profile.ok) return profile;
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
    profile: profile.value,
  });
}

function decodeScopedSealedChatRow(raw: unknown, path: Path, groupId: string): ValidationResult<SealedChatRow, WireIssue> {
  const row = decodeSealedChatRow(raw, path);
  if (!row.ok) return row;
  return row.value.groupId === groupId ? row : fail([...path, "groupId"]);
}

export function decodeSealedGroupLedgerMetadata(
  raw: unknown,
  path: Path = [],
): ValidationResult<SealedGroupLedgerMetadata, WireIssue> {
  return decodeMetadata(raw, path, decodeScopedSealedChatRow);
}

function decodeBootstrap<Metadata>(
  raw: unknown,
  path: Path,
  decodeGroupMetadata: (raw: unknown, path: Path) => ValidationResult<Metadata, WireIssue>,
): ValidationResult<BootstrapWithGroups<Metadata>, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, BOOTSTRAP_OVERVIEW_KEYS, path);
  if (!keys.ok) return keys;
  const me = decodeMe(raw.me, [...path, "me"]);
  if (!me.ok) return me;
  const groups = arrayOf(raw.groups, [...path, "groups"], decodeGroupMetadata);
  if (!groups.ok) return groups;
  const serverTime = str(raw.serverTime, [...path, "serverTime"]);
  return serverTime.ok
    ? ok({ me: me.value, groups: groups.value, serverTime: serverTime.value })
    : serverTime;
}

export function decodeSealedLedgerBootstrap(
  raw: unknown,
  path: Path = [],
): ValidationResult<SealedLedgerBootstrap, WireIssue> {
  return decodeBootstrap(raw, path, decodeSealedGroupLedgerMetadata);
}
const GROUP_OVERVIEW_V2_KEYS = [
  "snapshot",
  "overview",
  "archivedAt",
  "financialHistorySharedAt",
  "formerMembers",
] as const;
const GROUP_OVERVIEW_DATA_KEYS = ["avatar", "spending"] as const;
const GROUP_AVATAR_INITIALS_KEYS = ["kind"] as const;
const GROUP_AVATAR_EMOJI_KEYS = ["kind", "emoji"] as const;
const GROUP_AVATAR_PHOTO_KEYS = ["kind", "photoId"] as const;
const GROUP_SPENDING_KEYS = ["totalCents", "participants"] as const;
const GROUP_SPENDING_USER_KEYS = ["kind", "participantId", "user", "shareCents"] as const;
const GROUP_SPENDING_GUEST_KEYS = [
  "kind",
  "participantId",
  "displayName",
  "shareCents",
] as const;
const GROUP_KINDS = ["initials", "emoji", "photo"] as const;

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

function decodeSpendingRow(
  raw: unknown,
  path: Path,
): ValidationResult<GroupSpendingRow, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const kind = oneOf(raw.kind, ["user", "guest"] as const, [...path, "kind"]);
  if (!kind.ok) return kind;
  const participantId = id(raw.participantId, [...path, "participantId"]);
  if (!participantId.ok) return participantId;
  const shareCents = nonnegativeSafeInteger(raw.shareCents, [...path, "shareCents"]);
  if (!shareCents.ok) return shareCents;

  if (kind.value === "user") {
    const keys = exactKeys(raw, GROUP_SPENDING_USER_KEYS, path);
    if (!keys.ok) return keys;
    const user = decodeUserProfile(raw.user, [...path, "user"]);
    return user.ok
      ? ok({ kind: "user", participantId: participantId.value, user: user.value, shareCents: shareCents.value })
      : user;
  }

  const keys = exactKeys(raw, GROUP_SPENDING_GUEST_KEYS, path);
  if (!keys.ok) return keys;
  const displayName = str(raw.displayName, [...path, "displayName"]);
  return displayName.ok
    ? ok({ kind: "guest", participantId: participantId.value, displayName: displayName.value, shareCents: shareCents.value })
    : displayName;
}

function decodeSpending(raw: unknown, path: Path): ValidationResult<GroupSpending, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, GROUP_SPENDING_KEYS, path);
  if (!keys.ok) return keys;
  const totalCents = nonnegativeSafeInteger(raw.totalCents, [...path, "totalCents"]);
  if (!totalCents.ok) return totalCents;
  const participants = arrayOf(raw.participants, [...path, "participants"], decodeSpendingRow);
  return participants.ok ? ok({ totalCents: totalCents.value, participants: participants.value }) : participants;
}

function decodeOverview(
  raw: unknown,
  path: Path,
): ValidationResult<GroupOverviewData, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, GROUP_OVERVIEW_DATA_KEYS, path);
  if (!keys.ok) return keys;
  const avatar = decodeAvatar(raw.avatar, [...path, "avatar"]);
  if (!avatar.ok) return avatar;
  if (raw.spending === null) return ok({ avatar: avatar.value, spending: null });
  const spending = decodeSpending(raw.spending, [...path, "spending"]);
  return spending.ok ? ok({ avatar: avatar.value, spending: spending.value }) : spending;
}

export function decodeGroupOverviewV2(
  raw: unknown,
  path: Path = [],
): ValidationResult<GroupSnapshot, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, GROUP_OVERVIEW_V2_KEYS, path);
  if (!keys.ok) return keys;
  const snapshot = decodeGroupSnapshot(raw.snapshot, [...path, "snapshot"]);
  if (!snapshot.ok) return snapshot;
  const overview = decodeOverview(raw.overview, [...path, "overview"]);
  if (!overview.ok) return overview;
  const archivedAt = nullableStr(raw.archivedAt, [...path, "archivedAt"]);
  if (!archivedAt.ok) return archivedAt;
  const financialHistorySharedAt = nullableStr(raw.financialHistorySharedAt, [
    ...path,
    "financialHistorySharedAt",
  ]);
  if (!financialHistorySharedAt.ok) return financialHistorySharedAt;
  const formerMembers = arrayOf(
    raw.formerMembers,
    [...path, "formerMembers"],
    decodeUserProfile,
  );
  if (!formerMembers.ok) return formerMembers;

  return ok({
    ...snapshot.value,
    overview: overview.value,
    archivedAt: archivedAt.value,
    financialHistorySharedAt: financialHistorySharedAt.value,
    formerMembers: formerMembers.value,
  });
}

export function decodeBootstrapOverviewV2(
  raw: unknown,
  path: Path = [],
): ValidationResult<Bootstrap, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, BOOTSTRAP_OVERVIEW_KEYS, path);
  if (!keys.ok) return keys;
  const me = decodeMe(raw.me, [...path, "me"]);
  if (!me.ok) return me;
  const groups = arrayOf(raw.groups, [...path, "groups"], decodeGroupOverviewV2);
  if (!groups.ok) return groups;
  const serverTime = str(raw.serverTime, [...path, "serverTime"]);
  return serverTime.ok
    ? ok({ me: me.value, groups: groups.value, serverTime: serverTime.value })
    : serverTime;
}
