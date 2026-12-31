import type { DraftHeader } from "@/expenses/domain/expense-draft";
import type { GroupMember } from "@/groups/domain/group";
import type {
  ChangeSummary,
  ExpenseDetail,
  ExpenseGroupSummary,
  ExpenseHeader,
  ExpensePayload,
  ExpenseReadHealth,
  ExpenseRecord,
  ExpenseVersion,
  Participant,
} from "@/ledger/domain/expense-record";
import type { Person } from "@/people/domain/person";
import { person } from "@/test/store-fixtures";

export const userAlice = person({ id: "user-alice", handle: "alice", name: "Alice Silva" });
export const userBob = person({ id: "user-bob", handle: "bob", name: "Bob Santos" });
export const userCarlos = person({ id: "user-carlos", handle: "carlos", name: "Carlos Souza" });

export function makeExpense(overrides: Partial<DraftHeader> = {}): DraftHeader {
  return {
    id: "expense-1",
    groupId: "group-1",
    creatorId: "user-alice",
    expenseType: "itemized",
    title: "Jantar",
    serviceFeeBasisPoints: 1000,
    fixedFees: 0,
    discountCents: 0,
    createdAt: "2024-01-01T00:00:00Z",
    ...overrides,
  };
}

export function expenseHeader(
  fields: Pick<ExpenseHeader, "title" | "totalCents"> & Partial<ExpenseHeader>,
): ExpenseHeader {
  return {
    occurredOn: "2026-11-26",
    merchantName: null,
    expenseType: "single_amount",
    serviceFeeBasisPoints: 0,
    fixedFeeCents: 0,
    discountCents: 0,
    ...fields,
  };
}

export function expensePayload(fields: Partial<ExpensePayload> = {}): ExpensePayload {
  return { items: [], participants: [], shares: [], payers: [], itemAssignments: null, ...fields };
}

export function changeSummary(fields: Partial<ChangeSummary> = {}): ChangeSummary {
  return {
    title: null,
    totalCents: null,
    participantsAdded: [],
    participantsRemoved: [],
    payersChanged: false,
    ...fields,
  };
}

export function readHealth(fields: Partial<ExpenseReadHealth> = {}): ExpenseReadHealth {
  return {
    invalidLatest: false,
    unsupported: false,
    contentInconsistent: false,
    chainValid: true,
    lastRecordedVersionNo: 1,
    ...fields,
  };
}

export function makeExpenseVersion(overrides: Partial<ExpenseVersion> = {}): ExpenseVersion {
  return {
    expenseId: "exp-detail-1",
    versionNo: 1,
    authorId: "user-alice",
    createdAt: "2026-09-01T12:00:00Z",
    occurredOn: "2026-08-30",
    title: "Jantar",
    merchantName: null,
    expenseType: "itemized",
    totalCents: 11000,
    serviceFeeBasisPoints: 1000,
    fixedFeeCents: 0,
    discountCents: 0,
    payload: expensePayload(),
    changeSummary: null,
    ...overrides,
  };
}

export function makeUserParticipant(
  index: number,
  shareCents: number,
  paidCents = 0,
  user: Person = userAlice,
): Participant {
  return { participantIndex: index, kind: "user", shareCents, paidCents, user, guest: null };
}

export function makeGuestParticipant(
  index: number,
  shareCents: number,
  guest = { id: "guest-uuid-1", displayName: "Maria", claimLinkGeneration: 0 },
): Participant {
  return { participantIndex: index, kind: "guest", shareCents, paidCents: 0, user: null, guest };
}

export function makeGroupMember(userId: string, name: string): GroupMember {
  return {
    groupId: "group-1",
    userId,
    status: "accepted",
    invitedBy: null,
    acceptedAt: "2026-08-01T00:00:00Z",
    user: person({ id: userId, handle: name.toLowerCase().split(" ")[0], name }),
  };
}

export function makeExpenseDetail(
  input: {
    expense?: Partial<ExpenseRecord>;
    current?: Partial<ExpenseVersion>;
    versions?: ExpenseVersion[];
    participants?: Participant[];
    group?: Partial<ExpenseGroupSummary>;
  } = {},
): ExpenseDetail {
  const { expense = {}, group = {} } = input;
  const current = makeExpenseVersion({
    expenseId: expense.id ?? "exp-detail-1",
    authorId: expense.creatorId ?? "user-alice",
    ...input.current,
  });
  return {
    expense: {
      id: "exp-detail-1",
      groupId: group.id ?? "group-1",
      creatorId: "user-alice",
      status: "active",
      currentVersionNo: current.versionNo,
      lastRecordedVersionNo: current.versionNo,
      occurredOn: current.occurredOn,
      createdAt: "2026-08-30T10:00:00Z",
      deletedAt: null,
      deletedBy: null,
      ...expense,
    },
    current,
    versions: input.versions ?? [current],
    participants: input.participants ?? [makeUserParticipant(0, 11000, 11000)],
    group: { id: expense.groupId ?? "group-1", name: "Amigos", kind: "group", ...group },
  };
}
