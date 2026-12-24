import type { MutationAck } from "@/ledger/domain/mutation-ack";
import type {
  ExpenseItemAssignmentPayload,
  ExpenseItemPayload,
  ExpensePayerPayload,
  ParticipantRef,
  ExpenseStatus,
} from "@/ledger/domain/expense-record";
import type { UserProfile } from "@/people/domain/person";
import type { AssignmentItemSplitMode } from "@/expenses/domain/claim-mode";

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

export type AssignmentRoomStatus = "open" | "closed" | "finalized" | "cancelled";

export type AssignmentRoomActivity =
  { revision: number; observedAt: number } &
  (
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
    | { kind: "status"; status: AssignmentRoomStatus }
    | { kind: "updated" }
  );

export type AssignmentGroupTarget =
  | { kind: "existing"; groupId: string }
  | { kind: "new"; name: string };

/** One receipt line. Room-only fields extend the persisted payload shape. */
export interface AssignmentRoomItem extends ExpenseItemPayload {
  id: string;
  /** Immutable ordering key; canonical payloads sort on it. */
  ordinal: number;
  /** Bumped on every claim-driven change for optimistic concurrency. */
  revision: number;
  splitMode: AssignmentItemSplitMode;
}

export interface AssignmentRoomParticipant {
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
export interface AssignmentRoomClaim {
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
}

export type AssignmentRoomCompletionAction =
  | { kind: "view_expense"; expenseId: string; groupId: string }
  | { kind: "accept_invitation"; expenseId: string; groupId: string }
  | { kind: "claim_guest" }
  | { kind: "sign_in" }
  | { kind: "unavailable" };

export interface AssignmentRoomCompletion {
  roomId: string;
  bill: AssignmentBillBreakdown;
  selfParticipantIndex: number | null;
  action: AssignmentRoomCompletionAction;
}

/**
 * A finalized room's encrypted completion: the current version's bill
 * capsule, opened client-side with the room key, and the viewer's next step.
 * Group and expense ids appear only in actions for the viewer's own account.
 */
export type AssignmentRoomLedgerCompletion = {
  roomId: string;
  versionNo: number;
  lifecycle: ExpenseStatus;
  billCt: string;
  action: AssignmentRoomCompletionAction;
};

/** The room guest keyring travels only while sealed at the group's current epoch. */
export type AssignmentRoomLedgerGuestRedeem = {
  ack: MutationAck;
  keyring: { groupId: string; currentEpoch: number; sealedKeyring: string } | null;
};

/**
 * Full room state as seen by any member. The header fields mirror the existing
 * expense header fixed to the itemized type. Internal identifiers stay out:
 * participants expose display data only.
 */
export interface AssignmentRoomSnapshot {
  id: string;
  revision: number;
  status: AssignmentRoomStatus;
  title: string;
  occurredOn: string;
  serviceFeeBasisPoints: number;
  fixedFeeCents: number;
  totalCents: number;
  selfParticipantId: string;
  items: AssignmentRoomItem[];
  participants: AssignmentRoomParticipant[];
  claims: AssignmentRoomClaim[];
  topic: string | null;
}

/**
 * Role-scoped room view. Only the host sees the group target and the mapping
 * from room participants to ledger participant refs; those carry the verified
 * account identity that participant views must never expose.
 */
export type AssignmentRoomView =
  | { role: "participant"; room: AssignmentRoomSnapshot }
  | {
      role: "host";
      room: AssignmentRoomSnapshot;
      groupTarget: AssignmentGroupTarget;
      participantRefs: Array<{ participantId: string; ref: ParticipantRef }>;
    };

/** Optimistic claim write; `expectedItemRevision` rejects stale writers. */
export interface SetAssignmentClaimInput {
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
export interface SetAssignmentItemClaimsInput {
  roomId: string;
  itemId: string;
  expectedItemRevision: number;
  shares: AssignmentItemShare[];
}

export interface SetAssignmentShareMemberInput {
  roomId: string;
  itemId: string;
  participantId: string;
  member: boolean;
}

export interface SetAssignmentItemSplitModeInput {
  roomId: string;
  itemId: string;
  expectedItemRevision: number;
  splitMode: AssignmentItemSplitMode;
}

export interface SplitAssignmentLeftoversInput {
  roomId: string;
  items: Array<{ itemId: string; expectedItemRevision: number }>;
  participantIds: string[];
}

export interface AssignmentRoomClaimer {
  participantId: string;
  userId: string | null;
  name: string;
  avatarUrl: string | null;
}

interface AssignmentRoomSummaryHeader {
  id: string;
  groupId: string | null;
  status: AssignmentRoomStatus;
  revision: number;
  host: UserProfile;
  createdAt: string;
  itemCount: number;
  ownedItemCount: number;
  expenseId: string | null;
}

export interface OpenedAssignmentRoomSummary extends AssignmentRoomSummaryHeader {
  locked: false;
  title: string;
  occurredOn: string;
  totalCents: number;
  claimers: AssignmentRoomClaimer[];
}

/** Listed room whose key is absent on this device: its row stays, its contents stay sealed. */
export interface LockedAssignmentRoomSummary extends AssignmentRoomSummaryHeader {
  locked: true;
}

export type AssignmentRoomSummary = OpenedAssignmentRoomSummary | LockedAssignmentRoomSummary;

export type OpenAssignmentRoom = AssignmentRoomSummary & { joined: boolean };

export type AssignmentRoomAccess = "none" | "joined" | "removed";

export interface AssignmentRoomAccessEntry {
  roomId: string;
  access: AssignmentRoomAccess;
}

/** Wrapped delivery of a room key: the host's owner wrap, or the target group's epoch wrap. */
export type LedgerRoomKey =
  | { kind: "owner"; ct: string }
  | { kind: "group"; groupId: string; epoch: number; ct: string };

export type HomeRoomCardItem = {
  hostLabel: string;
  placeLabel: string;
} & (
  | { kind: "hosted"; room: AssignmentRoomSummary }
  | { kind: "open"; room: OpenAssignmentRoom }
);
