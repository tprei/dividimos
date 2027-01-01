import type { MutationAck } from "@/ledger/domain/mutation-ack";
import type {
  ExpenseItemAssignmentPayload,
  ExpenseItemPayload,
  ExpensePayerPayload,
  ParticipantRef,
  ExpenseStatus,
} from "@/ledger/domain/expense-record";
import type { Person } from "@/people/domain/person";
import type { ClaimMode } from "@/expenses/domain/claim-mode";

/**
 * Live receipt-room contracts for exact item assignment.
 *
 * A receipt room is a pre-expense surface: the host pins a receipt, verified
 * users and anonymous guests join, and everyone claims fractions of each line.
 * Claim arithmetic lives in `@/rooms/domain/room-division`; this module owns the
 * shared shapes only.
 *
 * Privacy invariants: participant views never carry internal user IDs, guest
 * redemption tokens, group IDs, or the receipt access key. Verified account
 * identity travels only in the host view's `participantRefs`; a plain
 * participant view is the snapshot alone.
 */

export type RoomStatus = "open" | "closed" | "finalized" | "cancelled";

export type RecentRoomActivity = { revision: number; observedAt: number } & (
  | { kind: "joined"; participantIds: string[]; burstStartedAt: number }
  | {
      kind: "claims";
      changes: Array<{
        itemId: string;
        participantId: string;
        beforeTicks: number;
        afterTicks: number;
      }>;
    }
  | { kind: "removed"; participantIds: string[] }
  | { kind: "status"; status: RoomStatus }
  | { kind: "updated" }
);

export type AssignmentGroupTarget = { kind: "existing"; groupId: string } | { kind: "new"; name: string };

/** One receipt line. Room-only fields extend the persisted payload shape. */
export interface RoomItem extends ExpenseItemPayload {
  id: string;
  /** Immutable ordering key; canonical payloads sort on it. */
  ordinal: number;
  /** Bumped on every claim-driven change for optimistic concurrency. */
  revision: number;
  splitMode: ClaimMode;
}

export interface RoomParticipant {
  id: string;
  /** Immutable ordering key; canonical participant indexes follow it. */
  ordinal: number;
  displayName: string;
  avatarUrl: string | null;
  isGuest: boolean;
  removed: boolean;
  erased: boolean;
  done: boolean;
}

/** One participant's consumption of one item, in raw room ticks. */
export interface RoomClaim {
  itemId: string;
  participantId: string;
  ticks: number;
}

/**
 * The finalized bill projection. `shares` and `participants` are parallel
 * arrays over canonical participant indexes; `totalCents` is the exact grand
 * total (items plus service and fixed fees).
 */
export interface AssignmentBillBreakdown {
  status: ExpenseStatus;
  versionNo: number;
  title: string;
  occurredOn: string;
  items: ExpenseItemPayload[];
  itemAssignments: ExpenseItemAssignmentPayload[] | null;
  participants: Array<{
    participantIndex: number;
    displayName: string;
    avatarUrl: string | null;
    isGuest: boolean;
    /** Live-room erasure, overlaid by withErasedParticipants; the sealed bill never carries it. */
    erased: boolean;
  }>;
  shares: number[];
  payers: ExpensePayerPayload[];
  totalCents: number;
  serviceFeeBasisPoints: number;
  fixedFeeCents: number;
  discountCents: number;
}

export type RoomCompletionAction =
  | { kind: "view_expense"; expenseId: string; groupId: string }
  | { kind: "accept_invitation"; expenseId: string; groupId: string }
  | { kind: "claim_guest" }
  | { kind: "sign_in" }
  | { kind: "unavailable" };

/** The bills a claim of the room's guest would take, and the ledger fact that last changed one of them. */
export interface GuestBills {
  count: number;
  changedAtSeq: number;
}

export interface RoomCompletion {
  roomId: string;
  bill: AssignmentBillBreakdown;
  /** Which place of the room each person of the bill had. */
  seats: readonly RoomBillIndex[];
  selfParticipantIndex: number | null;
  action: RoomCompletionAction;
  guestBills: GuestBills | null;
}

/**
 * A finalized room's encrypted completion: the current version's bill
 * capsule, opened client-side with the room key, and the viewer's next step.
 * Group and expense ids appear only in actions for the viewer's own account.
 */
export type RoomLedgerCompletion = {
  roomId: string;
  versionNo: number;
  lifecycle: ExpenseStatus;
  billCt: string;
  action: RoomCompletionAction;
  guestBills: GuestBills | null;
};

/** The room guest keyring travels only while sealed at the group's current epoch. */
export type RoomLedgerGuestRedeem = {
  ack: MutationAck;
  keyring: { groupId: string; currentEpoch: number; sealedKeyring: string } | null;
};

/**
 * Full room state as seen by any member. The header fields mirror the existing
 * expense header fixed to the itemized type. Internal identifiers stay out:
 * participants expose display data only.
 */
export interface RoomSnapshot {
  id: string;
  revision: number;
  status: RoomStatus;
  title: string;
  occurredOn: string;
  serviceFeeBasisPoints: number;
  fixedFeeCents: number;
  discountCents: number;
  totalCents: number;
  selfParticipantId: string;
  items: RoomItem[];
  participants: RoomParticipant[];
  claims: RoomClaim[];
  topic: string | null;
}

/**
 * Role-scoped room view. Only the host sees the group target and the mapping
 * from room participants to ledger participant refs; those carry the verified
 * account identity that participant views must never expose.
 */
export type RoomView =
  | { role: "participant"; room: RoomSnapshot }
  | {
      role: "host";
      room: RoomSnapshot;
      groupTarget: AssignmentGroupTarget;
      participantRefs: Array<{ participantId: string; ref: ParticipantRef }>;
    };

/** Optimistic claim write; `expectedItemRevision` rejects stale writers. */
export interface ClaimItemInput {
  roomId: string;
  itemId: string;
  participantId: string;
  expectedItemRevision: number;
  ticks: number;
}

/** One participant's share of one item, in raw room ticks. */
export interface AssignmentItemShare {
  participantId: string;
  ticks: number;
}

/** Host write of several shares of one item in one revision; `expectedItemRevision` rejects stale writers. */
export interface AssignItemInput {
  roomId: string;
  itemId: string;
  expectedItemRevision: number;
  shares: AssignmentItemShare[];
}

export interface ShareItemInput {
  roomId: string;
  itemId: string;
  participantId: string;
  member: boolean;
}

export interface MoveShareInput {
  roomId: string;
  fromItemId: string;
  toItemId: string;
  participantId: string;
}

export interface SetClaimModeInput {
  roomId: string;
  itemId: string;
  expectedItemRevision: number;
  splitMode: ClaimMode;
}

export interface DivideLeftoversInput {
  roomId: string;
  items: Array<{ itemId: string; expectedItemRevision: number }>;
  participantIds: string[];
}

export interface RoomClaimer {
  participantId: string;
  userId: string | null;
  name: string;
  avatarUrl: string | null;
}

interface RoomSummaryHeader {
  id: string;
  groupId: string | null;
  status: RoomStatus;
  revision: number;
  host: Person;
  createdAt: string;
  itemCount: number;
  ownedItemCount: number;
  expenseId: string | null;
}

export interface OpenedRoomSummary extends RoomSummaryHeader {
  locked: false;
  title: string;
  occurredOn: string;
  totalCents: number;
  claimers: RoomClaimer[];
}

/** Listed room whose key is absent on this device: its row stays, its contents stay sealed. */
export interface LockedRoomSummary extends RoomSummaryHeader {
  locked: true;
}

export type RoomSummary = OpenedRoomSummary | LockedRoomSummary;

export type OpenRoom = RoomSummary & { joined: boolean };

export type RoomAccess = "none" | "joined" | "removed";

export interface RoomAccessEntry {
  roomId: string;
  access: RoomAccess;
}

/** Wrapped delivery of a room key: the host's owner wrap, or the target group's epoch wrap. */
export type LedgerRoomKey =
  { kind: "owner"; ct: string } | { kind: "group"; groupId: string; epoch: number; ct: string };

export type HomeRoomCardItem = {
  hostLabel: string;
  placeLabel: string;
} & ({ kind: "hosted"; room: RoomSummary } | { kind: "open"; room: OpenRoom });

export interface CreateRoomInput {
  groupTarget: AssignmentGroupTarget;
  header: {
    title: string;
    occurredOn: string;
    serviceFeeBasisPoints: number;
    fixedFeeCents: number;
    discountCents: number;
  };
  items: Array<ExpenseItemPayload & { splitMode: ClaimMode }>;
  participants: Array<{
    id: string;
    displayName: string;
    userId: string | null;
  }>;
}

/**
 * The encrypted bill capsule a finalized room serves to people who hold the
 * room key but no group epoch keys. Scope is the room plus the expense
 * version and lifecycle the capsule was sealed for, so a capsule never
 * decrypts against another room, version or lifecycle.
 */
export type RoomBillIndex = { roomParticipantId: string; index: number };

export type SealedRoomClaimer = { participantId: string; userId: string | null; personCt: Uint8Array | null };

export type SealedRoomSummary = {
  id: string;
  groupId: string | null;
  status: RoomStatus;
  revision: number;
  headerCt: Uint8Array;
  summaryCt: Uint8Array;
  itemCount: number;
  ownedItemCount: number;
  claimers: SealedRoomClaimer[];
  host: Person;
  createdAt: string;
  expenseId: string | null;
};

export type RoomFinalizationParticipant = { roomParticipantId: string; userId: string | null };
