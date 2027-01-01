import type { FormerGuest, GroupGuest, GroupSpending } from "@/ledger/domain/spending";
import type { PaymentRecord, Settlement } from "@/ledger/domain/settlement-record";
import type {
  ExpenseReadHealth,
  ExpenseDetail,
  ExpenseGroupSummary,
  ExpensePayload,
  ExpenseRecord,
  ExpenseSummary,
  ExpenseVersion,
  Participant,
} from "@/ledger/domain/expense-record";
import type { Person } from "@/people/domain/person";
import { checkContentAgainstMoney } from "@/ledger/domain/build-facts";
import { type ExpenseCurrentVersion, type ExpenseFoldEntry, type GroupLedgerState } from "./fold";
import { groupSpendingOf as groupSpendingFoldOf } from "./group-spending";
import { expenseShareOf, payerOf } from "./group-balances";
import { assignmentsByAccount, moneyByAccount, type MoneyByAccount } from "./by-account";
import { buildChangeSummary } from "./change-summary";
import { isRefundBill } from "./refund-bill";
import { discountCentsOf, type ExpenseContent, type MoneyV1 } from "./facts";

export type ContentVersions = ReadonlyMap<string, ReadonlyMap<number, ExpenseContent>>;

/**
 * Plaintext the fold does not carry: member and former member profiles,
 * claim-link generations from the expense locator, and the verified history
 * rows (author, timestamp, decrypted money) of an opened expense.
 */
export type LedgerVersionRow = {
  expenseId: string;
  versionNo: number;
  authorId: string;
  createdAt: string;
  money: MoneyV1;
};

export type LedgerMeta = {
  group: ExpenseGroupSummary;
  profiles: ReadonlyMap<string, Person>;
  guestClaimLinkGenerations: ReadonlyMap<string, number>;
  versions: ReadonlyMap<string, ReadonlyMap<number, LedgerVersionRow>>;
};

function contentAt(contents: ContentVersions, expenseId: string, versionNo: number): ExpenseContent | null {
  return contents.get(expenseId)?.get(versionNo) ?? null;
}

function versionRowOf(
  meta: LedgerMeta,
  current: ExpenseCurrentVersion,
  expenseId: string,
  versionNo: number,
): LedgerVersionRow | null {
  if (versionNo === current.versionNo) {
    return { expenseId, versionNo, authorId: current.authorId, createdAt: current.createdAt, money: current.money };
  }
  return meta.versions.get(expenseId)?.get(versionNo) ?? null;
}

function previousValidVersionNo(entry: ExpenseFoldEntry, versionNo: number): number | null {
  let previous: number | null = null;
  for (const record of entry.versions) {
    if (record.valid && record.versionNo < versionNo && (previous === null || record.versionNo > previous)) {
      previous = record.versionNo;
    }
  }
  return previous;
}

export function byCreatedAtDescIdDesc(
  a: { id: string; createdAt: string },
  b: { id: string; createdAt: string },
): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
  if (a.id !== b.id) return a.id < b.id ? 1 : -1;
  return 0;
}

function payloadOf({ money, placeOf }: MoneyByAccount, content: ExpenseContent): ExpensePayload {
  return {
    items: content.items.map((item) => ({
      description: item.description,
      quantityMilliunits: item.quantityMilliunits,
      unitPriceCents: item.unitPriceCents,
      totalPriceCents: item.totalPriceCents,
      ...(item.icon === null ? {} : { icon: item.icon }),
    })),
    participants: money.participants,
    shares: money.shares,
    payers: money.payers,
    itemAssignments: content.itemAssignments && assignmentsByAccount(content.itemAssignments, placeOf),
    splitMethod: content.splitMethod,
  };
}

function participantsOf({ participants, shares, payers }: MoneyV1, meta: LedgerMeta): Participant[] {
  const paid = participants.map(() => 0);
  for (const { participantIndex, amountCents } of payers) paid[participantIndex] += amountCents;
  return participants.map((participant, participantIndex): Participant => {
    const part = { participantIndex, shareCents: shares[participantIndex], paidCents: paid[participantIndex] };
    if (participant.kind === "user") {
      return { ...part, kind: "user", user: meta.profiles.get(participant.userId) ?? null, guest: null };
    }
    const { guestId: id, displayName } = participant;
    const claimLinkGeneration = meta.guestClaimLinkGenerations.get(id) ?? 0;
    return { ...part, kind: "guest", user: null, guest: { id, displayName, claimLinkGeneration } };
  });
}

export function settlementsOf(state: GroupLedgerState): Settlement[] {
  const rows: Settlement[] = [];
  for (const settlement of state.settlements.values()) {
    if (!settlement.valid) continue;
    rows.push({
      id: settlement.settlementId,
      operationId: settlement.operationId,
      groupId: state.groupId,
      ...payerOf(state, settlement),
      toUserId: settlement.toUserId,
      amountCents: settlement.amountCents,
      status: settlement.voided ? "voided" : "confirmed",
      createdBy: settlement.authorId,
      createdAt: settlement.createdAt,
      confirmedAt: settlement.createdAt,
      voidedAt: settlement.voidedAt,
      voidedBy: settlement.voidedBy,
    });
  }
  return rows.sort(byCreatedAtDescIdDesc);
}

export function paymentsOf(state: GroupLedgerState): PaymentRecord[] {
  const rows: PaymentRecord[] = [];
  for (const settlement of state.settlements.values()) {
    if (!settlement.valid || settlement.voided) continue;
    rows.push({
      id: settlement.settlementId,
      expenseId: settlement.billExpenseId ?? null,
      fromId: payerOf(state, settlement).fromId,
      toUserId: settlement.toUserId,
      amountCents: settlement.amountCents,
      createdAt: settlement.createdAt,
    });
  }
  return rows;
}

/**
 * Content is paged, so a summary may exist before its decrypted content
 * does: title/merchant/occurredOn stay empty while `money` (always
 * downloaded) still drives type and totals, and `expenseHealthOf` reports
 * the summary as not display-ready.
 */
export function expenseSummariesOf(input: {
  state: GroupLedgerState;
  contents: ContentVersions;
  viewerId: string;
}): ExpenseSummary[] {
  const { state, contents, viewerId } = input;
  const rows: ExpenseSummary[] = [];
  for (const [expenseId, entry] of state.expenses) {
    const { current, creatorId, createdAt } = entry;
    if (current === null || creatorId === null || createdAt === null) continue;
    const content = contentAt(contents, expenseId, current.versionNo);
    const shares = expenseShareOf(state, expenseId, viewerId);
    rows.push({
      id: expenseId,
      groupId: state.groupId,
      creatorId,
      status: current.lifecycle,
      occurredOn: content?.occurredOn ?? "",
      createdAt,
      versionNo: current.versionNo,
      title: content?.title ?? "",
      merchantName: content?.merchantName ?? null,
      expenseType: current.money.expenseType,
      totalCents: current.money.totalCents,
      myShareCents: shares.myShareCents,
      myPaidCents: shares.myPaidCents,
      participantCount: moneyByAccount(state.guestClaims, current.money).money.participants.length,
    });
  }
  return rows.sort(byCreatedAtDescIdDesc);
}

export function expenseDetailOf(input: {
  state: GroupLedgerState;
  contents: ContentVersions;
  expenseId: string;
  meta: LedgerMeta;
}): ExpenseDetail | null {
  const { state, contents, expenseId, meta } = input;
  const entry = state.expenses.get(expenseId);
  const current = entry?.current ?? null;
  if (entry === undefined || current === null || entry.creatorId === null || entry.createdAt === null) {
    return null;
  }
  const currentContent = contentAt(contents, expenseId, current.versionNo);
  if (currentContent === null) return null;

  const versions: ExpenseVersion[] = [];
  const validRecords = [...entry.versions].filter((record) => record.valid).sort((a, b) => b.versionNo - a.versionNo);
  for (const record of validRecords) {
    const row = versionRowOf(meta, current, expenseId, record.versionNo);
    const content = contentAt(contents, expenseId, record.versionNo);
    if (row === null || content === null) continue;
    const byAccount = moneyByAccount(state.guestClaims, row.money);
    const previousNo = previousValidVersionNo(entry, record.versionNo);
    const previous = previousNo === null ? null : versionRowOf(meta, current, expenseId, previousNo);
    const previousContent = previousNo === null ? null : contentAt(contents, expenseId, previousNo);
    versions.push({
      expenseId,
      versionNo: record.versionNo,
      authorId: row.authorId,
      createdAt: row.createdAt,
      occurredOn: content.occurredOn,
      title: content.title,
      merchantName: content.merchantName,
      expenseType: row.money.expenseType,
      totalCents: row.money.totalCents,
      serviceFeeBasisPoints: content.serviceFeeBasisPoints,
      fixedFeeCents: content.fixedFeeCents,
      discountCents: discountCentsOf(content),
      payload: payloadOf(byAccount, content),
      changeSummary:
        previous !== null && previousContent !== null
          ? buildChangeSummary(
              { money: moneyByAccount(state.guestClaims, previous.money).money, title: previousContent.title },
              { money: byAccount.money, title: content.title },
            )
          : null,
    });
  }

  const deleted = current.lifecycle === "deleted";
  const expense: ExpenseRecord = {
    id: expenseId,
    groupId: state.groupId,
    creatorId: entry.creatorId,
    status: current.lifecycle,
    currentVersionNo: current.versionNo,
    lastRecordedVersionNo: entry.lastVersionNo,
    occurredOn: currentContent.occurredOn,
    createdAt: entry.createdAt,
    deletedAt: deleted ? current.createdAt : null,
    deletedBy: deleted ? current.authorId : null,
  };

  const currentVersion = versions.find((version) => version.versionNo === current.versionNo);
  if (currentVersion === undefined) return null;
  return {
    expense,
    current: currentVersion,
    versions,
    participants: participantsOf(moneyByAccount(state.guestClaims, current.money).money, meta),
    group: meta.group,
  };
}

export function groupSpendingOf(state: GroupLedgerState, profiles: ReadonlyMap<string, Person>): GroupSpending {
  const fold = groupSpendingFoldOf(state);
  return {
    totalCents: fold.totalCents,
    expenseCount: fold.expenseCount,
    participants: fold.participants.map((row) => {
      if (row.kind !== "user") return row;
      // Rows keep their place even when no profile is known for an id; a
      // blank profile renders empty instead of dropping the totals.
      const user = profiles.get(row.participantId) ?? {
        id: row.participantId,
        handle: "",
        name: "",
        avatarUrl: null,
        isBot: false,
      };
      return { ...row, user };
    }),
  };
}

/** Each guest on an active bill, once however many they are on, with the bill that changed last. */
export function guestsOf(state: GroupLedgerState): GroupGuest[] {
  const bills = [...state.expenses]
    .flatMap(([expenseId, { current, versions }]) => {
      if (current?.lifecycle !== "active") return [];
      const written = versions.findLast(({ versionNo, valid }) => valid && versionNo === current.versionNo);
      const { participants } = current.money;
      return [{ expenseId, participants, seq: written?.seq ?? 0 }];
    })
    .sort((a, b) => a.seq - b.seq);
  const guests = new Map<string, GroupGuest>();
  for (const { expenseId, participants } of bills) {
    for (const participant of participants) {
      if (participant.kind === "user" || state.guestClaims.has(participant.guestId)) continue;
      const { guestId: id, displayName } = participant;
      const before = guests.get(id);
      guests.set(id, {
        id,
        displayName: state.guestLabels.get(id) ?? displayName,
        expenseId,
        billCount: (before?.billCount ?? 0) + 1,
      });
    }
  }
  return [...guests.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
}

/** Who shares the active bill recorded last, by account or guest id. The next bill starts from them. */
export function lastBillPeopleOf(state: GroupLedgerState): string[] {
  let newest: { recordedSeq: number; money: MoneyV1 } | null = null;
  for (const [expenseId, { current, versions }] of state.expenses) {
    if (current?.lifecycle !== "active" || isRefundBill(expenseId)) continue;
    const recordedSeq = versions[0]?.seq ?? 0;
    if (newest === null || recordedSeq > newest.recordedSeq) newest = { recordedSeq, money: current.money };
  }
  if (newest === null) return [];
  const { participants, shares } = moneyByAccount(state.guestClaims, newest.money).money;
  return participants
    .filter((_, index) => shares[index] > 0)
    .map((participant) => (participant.kind === "user" ? participant.userId : participant.guestId));
}

export function formerGuestsOf(state: GroupLedgerState): FormerGuest[] {
  const current = new Set(guestsOf(state).map((guest) => guest.id));
  return [...state.guestLabels]
    .filter(([id]) => !current.has(id))
    .map(([id, displayName]) => ({ id, displayName, claimedBy: state.guestClaims.get(id) }))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
}

/**
 * Display health of the version a summary or detail shows. Missing content
 * counts as inconsistent: callers only project rows whose content they
 * already tried to open, so absence means it failed its attestation.
 */
export function expenseHealthOf(input: {
  state: GroupLedgerState;
  contents: ContentVersions;
  expenseId: string;
  chainValid: boolean | null;
}): ExpenseReadHealth | null {
  const entry = input.state.expenses.get(input.expenseId);
  const current = entry?.current ?? null;
  if (entry === undefined || current === null) return null;
  const content = contentAt(input.contents, input.expenseId, current.versionNo);
  return {
    invalidLatest: entry.invalidLatest,
    unsupported: entry.unsupported,
    contentInconsistent: content === null || !checkContentAgainstMoney(content, current.money),
    chainValid: input.chainValid,
    lastRecordedVersionNo: entry.lastVersionNo,
  };
}
