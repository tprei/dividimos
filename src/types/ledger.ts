import type {
  PixKeyType,
  NotificationCategory,
  NotificationPreferences,
} from "@/types";
import type { GroupProfileWire } from "@/lib/e2ee/group-profile";
import type { LedgerErrorCode } from "@/lib/sync/errors";
import type { AssignmentRoomAccess } from "@/types/assignment-room";
import type { SealedRoomSummary } from "@/lib/ledger/decode-sealed-room";
import type { AssignmentRoomSummary } from "@/types/assignment-room";

export type { PixKeyType, NotificationCategory, NotificationPreferences };

export type GroupKind = "group" | "dm";
export type MemberStatus = "invited" | "accepted";
export type ExpenseType = "itemized" | "single_amount";
export type ExpenseStatus = "active" | "deleted";
export type SettlementStatus = "confirmed" | "voided";
export type ParticipantKind = "user" | "guest";
export type EventKind =
  | "expense_created"
  | "expense_edited"
  | "expense_deleted"
  | "expense_restored"
  | "settlement_recorded"
  | "settlement_voided"
  | "member_invited"
  | "member_joined"
  | "member_left"
  | "member_removed"
  | "guest_claimed"
  | "assignment_room_opened"
  | "nudge";

export type VendorChargeStatus = "pending" | "received";

export interface UserProfile {
  id: string;
  handle: string;
  name: string;
  avatarUrl: string | null;
  isBot: boolean;
}

/** The account's active key material, bytea fields as `\\x…` hex. */
export interface ActiveAccountKey {
  generation: number;
  identityPublicKey: string;
  encryptionPublicKey: string;
  endorsement: string | null;
}

/** Lookup result: profile plus the active key so an inviter can wrap before sharing a group. */
export interface UserProfileWithKey extends UserProfile {
  key: ActiveAccountKey | null;
}

export interface Me extends UserProfile {
  email: string;
  pixKeyType?: PixKeyType | null;
  pixKeyHint?: string | null;
  onboarded: boolean;
  notificationPreferences: NotificationPreferences;
}

export interface Group {
  id: string;
  kind: GroupKind;
  name: string;
  creatorId: string;
  dmUserA: string | null;
  dmUserB: string | null;
  ledgerVersion: number;
  createdAt: string;
}

export type GroupWire = Omit<Group, "name">;

export interface GroupMember {
  groupId: string;
  userId: string;
  status: MemberStatus;
  invitedBy: string | null;
  acceptedAt: string | null;
  user: UserProfile;
}

export interface BalanceRow {
  kind: ParticipantKind;
  participantId: string;
  netCents: number;
}

export interface Transfer {
  fromKind: ParticipantKind;
  fromId: string;
  toId: string;
  amountCents: number;
}

export type ExpenseItemPayload = {
  description: string;
  quantityMilliunits: number;
  unitPriceCents: number;
  totalPriceCents: number;
  icon?: string;
};

export type ParticipantRef =
  | { kind: "user"; userId: string }
  | { kind: "guest"; guestId: string | null; displayName: string };

export type ExpensePayerPayload = {
  participantIndex: number;
  amountCents: number;
};

export type ExpenseItemAssignmentPayload = {
  itemIndex: number;
  participantIndex: number;
  amountCents: number;
};

/**
 * How the author described a single-amount division.
 *
 * The cents in `shares` stay authoritative. This records which control the
 * author used so reopening the expense shows that control instead of
 * inferring one from the amounts, which cannot tell an even split from a
 * custom one that happens to be even.
 */
export type ExpenseSplitMethod = "equal" | "percentage" | "fixed";

export type ExpensePayload = {
  items: ExpenseItemPayload[];
  participants: ParticipantRef[];
  shares: number[];
  payers: ExpensePayerPayload[];
  itemAssignments: ExpenseItemAssignmentPayload[] | null;
  /** Absent on versions written before this was recorded. */
  splitMethod?: ExpenseSplitMethod | null;
};

export interface ExpenseHeader {
  occurredOn: string;
  title: string;
  merchantName: string | null;
  expenseType: ExpenseType;
  totalCents: number;
  serviceFeeBasisPoints: number;
  fixedFeeCents: number;
  receiptAccessKey?: string | null;
}

export interface ChangeSummary {
  title: [string, string] | null;
  totalCents: [number, number] | null;
  participantsAdded: string[];
  participantsRemoved: string[];
  payersChanged: boolean;
}

export interface ExpenseVersion extends ExpenseHeader {
  expenseId: string;
  versionNo: number;
  authorId: string;
  createdAt: string;
  payload: ExpensePayload;
  changeSummary: ChangeSummary | null;
}

export interface ExpenseSummary {
  id: string;
  groupId: string;
  creatorId: string;
  status: ExpenseStatus;
  occurredOn: string;
  createdAt: string;
  versionNo: number;
  title: string;
  merchantName: string | null;
  expenseType: ExpenseType;
  totalCents: number;
  myShareCents: number;
  myPaidCents: number;
  participantCount: number;
}

export interface GuestParticipant {
  id: string;
  displayName: string;
  claimedBy: string | null;
  claimLinkGeneration: number;
}

export interface Participant {
  participantIndex: number;
  kind: ParticipantKind;
  shareCents: number;
  paidCents: number;
  user: UserProfile | null;
  guest: GuestParticipant | null;
}

export interface ExpenseRecord {
  id: string;
  groupId: string;
  creatorId: string;
  status: ExpenseStatus;
  currentVersionNo: number;
  lastRecordedVersionNo?: number;
  occurredOn: string;
  createdAt: string;
  deletedAt: string | null;
  deletedBy: string | null;
}

export interface ExpenseGroupSummary {
  id: string;
  name: string;
  kind: GroupKind;
}

export interface ExpenseDetail {
  expense: ExpenseRecord;
  current: ExpenseVersion;
  versions: ExpenseVersion[];
  participants: Participant[];
  group: ExpenseGroupSummary;
}

export interface Settlement {
  id: string;
  operationId: string;
  groupId: string;
  fromUserId?: string;
  fromKind?: ParticipantKind;
  fromId?: string;
  toUserId: string;
  amountCents: number;
  status: SettlementStatus;
  createdBy: string;
  createdAt: string;
  confirmedAt: string | null;
  voidedAt: string | null;
  voidedBy: string | null;
}

export interface GroupEvent {
  id: number;
  groupId: string;
  actorId: string | null;
  kind: EventKind;
  expenseId: string | null;
  settlementId: string | null;
  subjectUserId: string | null;
  payload: Record<string, unknown>;
  createdAt: string;
  actor: UserProfile | null;
  expenseTitle: string | null;
  assignmentRoom?: AssignmentRoomSummary | SealedRoomSummary | null;
  assignmentRoomAccess?: AssignmentRoomAccess;
}

type ChatMessageIdentity = {
  id: string;
  clientId: string;
  groupId: string;
  senderId: string;
  createdAt: string;
  sender: UserProfile | null;
};

export type ChatMessage = {
  id: string;
  clientId: string;
  groupId: string;
  senderId: string;
  createdAt: string;
  sender: UserProfile | null;
  erased: false;
  content: string;
} | {
  id: string;
  clientId: string;
  groupId: string;
  senderId: string;
  createdAt: string;
  sender: UserProfile | null;
  erased: true;
  content: null;
};

export type ChatLastMessage = Pick<ChatMessageIdentity, "senderId" | "createdAt" | "sender"> & (
  | { erased: false; content: string }
  | { erased: false; content: null; status: "locked" | "invalid" }
  | { erased: true; content: null }
);

export interface GroupGuest {
  id: string;
  displayName: string;
  expenseId: string;
}

export type GroupAvatar =
  | { kind: "initials" }
  | { kind: "emoji"; emoji: string }
  | { kind: "photo"; photoId: string };

export type GroupSpendingRow =
  | {
      kind: "user";
      participantId: string;
      user: UserProfile;
      shareCents: number;
    }
  | {
      kind: "guest";
      participantId: string;
      displayName: string;
      shareCents: number;
    };

export interface GroupSpending {
  totalCents: number;
  participants: GroupSpendingRow[];
}

export interface GroupOverviewData {
  avatar: GroupAvatar;
  spending: GroupSpending | null;
}

export interface SharedSpending {
  expenseCount: number;
  totalCents: number;
  myShareCents: number;
  theirShareCents: number;
}


export type DmState = "normal" | "declined";


export interface GroupSnapshot {
  group: Group;
  dmCounterparty: UserProfile | null;
  dmState?: DmState;
  members: GroupMember[];
  balances: BalanceRow[];
  guests: GroupGuest[];
  settlements: Settlement[];
  recentExpenses: ExpenseSummary[];
  lastEventId: number;
  unreadCount: number;
  lastMessage: ChatLastMessage | null;
  lastActivityAt: string | null;
  expenseCount: number;
  pairwiseEdges: Transfer[];
  archivedAt: string | null;
  financialHistorySharedAt: string | null;
  formerMembers: UserProfile[];
  formerGuests?: GroupGuest[];
  overview?: GroupOverviewData;
}

export type GroupLedgerMetadata = Pick<GroupSnapshot,
  "dmCounterparty" | "dmState" | "members" | "lastEventId" | "unreadCount" |
  "lastMessage" | "lastActivityAt" | "archivedAt" | "financialHistorySharedAt" | "formerMembers"
> & { group: GroupWire; profile: GroupProfileWire | null };

export type LedgerBootstrap = { me: Me; groups: GroupLedgerMetadata[]; serverTime: string };

export type LedgerExpenseContext = {
  groupId: string;
  assignmentRoom: { id: string; hostUserId: string } | null;
  claimLinks: { guestId: string; generation: number }[];
};

/** Wrapped delivery of a room key: the host's owner wrap, or the target group's epoch wrap. */
export type LedgerRoomKey =
  | { kind: "owner"; ct: string }
  | { kind: "group"; groupId: string; epoch: number; ct: string };

export type ExpenseReadHealth = {
  invalidLatest: boolean;
  unsupported: boolean;
  contentInconsistent: boolean;
  chainValid: boolean | null;
  lastRecordedVersionNo: number;
};

export type LedgerReadStatus =
  | { kind: "loading" }
  | { kind: "locked"; blockedAtSeq: number | null }
  | { kind: "ready"; lastSeq: number; pending?: true }
  | { kind: "stale"; lastSeq: number }
  | { kind: "error"; code: LedgerErrorCode };

/** This account's own Pix key as this device knows it: only type and masked hint, never the key. */
export type OwnPixStatus =
  | { kind: "loading" }
  | { kind: "missing" }
  | { kind: "locked" }
  | { kind: "invalid" }
  | { kind: "error"; code: LedgerErrorCode }
  | { kind: "ready"; type: PixKeyType; hint: string };

export type WireGroupSnapshot = Omit<
  GroupSnapshot,
  "archivedAt" | "financialHistorySharedAt" | "formerMembers"
>;

export interface GroupArchiveAck {
  groupId: string;
  archivedAt: string | null;
}

export type MutationAck = {
  groupId: string;
  ledgerVersion: number;
  eventId: number | null;
  expenseId?: string;
  versionNo?: number;
  settlementId?: string;
  created?: boolean;
};

interface VendorChargeBase {
  id: string;
  userId: string;
  status: VendorChargeStatus;
  createdAt: string;
  confirmedAt: string | null;
}

export interface OpenVendorCharge extends VendorChargeBase {
  locked: false;
  amountCents: number;
  description: string | null;
}

/** Listed, but its value is sealed under a key this device does not hold. */
export interface LockedVendorCharge extends VendorChargeBase {
  locked: true;
}

export interface VendorCharge {
  id: string;
  userId: string;
  amountCents: number;
  description: string | null;
  status: VendorChargeStatus;
  createdAt: string;
  confirmedAt: string | null;
}

export interface InviteLink {
  groupId: string;
  token: string;
  expiresAt: string | null;
  maxUses: number | null;
}

export interface InvitePreview {
  groupName?: string | null;
  memberCount: number | null;
  creatorName: string | null;
  valid: boolean;
  groupId?: string | null;
  currentEpoch?: number | null;
  sealedKeyring?: string | null;
  profilePreview?: GroupProfileWire | null;
}

export type LedgerClaimCapability =
  | { status: "not_found" }
  | { status: "already_claimed" }
  | {
      status: "ready";
      guestId: string;
      versionNo: number;
      groupId: string;
      currentEpoch: number;
      sealedKeyring: string;
      sealedPreview: string;
    };

export type IssuedLedgerClaim = { token: string; expiresAt: string };

export type RevokedLedgerClaim = { guestId: string };

export type MyPixCiphertext = { ct: string | null };

export type GroupPixCiphertext = { epoch: number; ct: string };

export type KeyedOnboardingAck = { kind: "completed" } | { kind: "already_completed" };

/** Strict `(created_at, id)` paging boundary shared by every cursored read. */
export interface PageCursor {
  createdAt: string;
  id: string;
}

export interface ConversationReadWatermark {
  lastReadAt: string;
  lastReadMessageId: string;
}

/** Envelope returned by the cursored charge history read. */
export interface ChargePage {
  charges: VendorCharge[];
  nextCursor: PageCursor | null;
  complete: boolean;
  total: number;
  receivedCount: number;
  /** Sum of today's received charges in Sao Paulo local time. */
  receivedTodayCents: number;
}

/** Envelope returned by every cursored expense history read. */
export interface ExpensePage {
  expenses: ExpenseSummary[];
  nextCursor: PageCursor | null;
  complete: boolean;
  /** Count over the whole visible scope, not the page. */
  total: number;
}

export interface Conversation {
  messages: ChatMessage[];
  messageCursor: PageCursor | null;
  messagesComplete: boolean;
  events: GroupEvent[];
  eventCursor: PageCursor | null;
  eventsComplete: boolean;
  readWatermark: ConversationReadWatermark | null;
}

export type LedgerPosition = { seq: number; versionNo: number | null };

export type LedgerEvent = Omit<GroupEvent, "expenseTitle"> & { ledgerPosition: LedgerPosition | null };

export type LedgerConversation = Omit<Conversation, "events"> & { events: LedgerEvent[] };

export interface WireIssue {
  code: "invalid_wire";
  path: readonly (string | number)[];
}
export type GuestClaimStatus = "ready" | "already_claimed" | "not_found";

export interface WireBootstrap {
  me: Me;
  groups: WireGroupSnapshot[];
  serverTime: string;
}

export interface Bootstrap {
  me: Me;
  groups: GroupSnapshot[];
  serverTime: string;
}

export interface GuestClaimResolution {
  guestId: string | null;
  displayName: string | null;
  expenseTitle: string | null;
  groupName: string | null;
  shareCents: number | null;
  status: GuestClaimStatus;
}
