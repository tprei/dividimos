import type { ValidationResult } from "@/lib/expense-money";
import { decodeSealedChatRow, type SealedChatRow } from "@/lib/ledger/decode-chat";
import {
  decodeGroup,
  decodeGroupMember,
  decodeMe,
  decodeUserProfile,
} from "@/lib/ledger/decode";
import type {
  GroupLedgerMetadata,
  LedgerBootstrap,
  UserProfile,
  WireIssue,
} from "@/types/ledger";
import { fail, ok, type Path } from "@/lib/wire";
import {
  arrayOf,
  exactKeys,
  isRecord,
  nullableStr,
  oneOf,
  str,
} from "@/lib/ledger/decode-expense";
import { decodeGroupProfileWire } from "@/lib/ledger/decode-group-profile";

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
