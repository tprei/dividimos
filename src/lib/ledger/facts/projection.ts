import type {
  ExpenseDetail,
  ExpenseGroupSummary,
  ExpensePayload,
  ExpenseRecord,
  ExpenseSummary,
  ExpenseVersion,
  GroupGuest,
  GroupMember,
  GroupSpending,
  Participant,
  Settlement,
} from "@/types/ledger";
import {
  expenseShareOf,
  groupSpendingOf as groupSpendingFoldOf,
  type ExpenseCurrentVersion,
  type ExpenseFoldEntry,
  type GroupLedgerState,
} from "./fold";
import { buildChangeSummary } from "./change-summary";
import type { ContentV1, MoneyV1 } from "./types";

export { sharedSpendingBetween } from "./fold";

type ContentVersions = ReadonlyMap<string, ReadonlyMap<number, ContentV1>>;

/**
 * Plaintext rows the server still sends alongside the encrypted facts:
 * member profiles, per-expense envelope timestamps, per-version envelope
 * authors with decrypted money, and settlement confirmation/void stamps.
 */
export type LedgerExpenseRow = {
  id: string;
  groupId: string;
  creatorId: string;
  createdAt: string;
  deletedAt: string | null;
};

export type LedgerVersionRow = {
  expenseId: string;
  versionNo: number;
  authorId: string;
  createdAt: string;
  money: MoneyV1 | null;
};

export type LedgerSettlementRow = {
  createdAt: string;
  voidedAt: string | null;
  voidedBy: string | null;
};

export type LedgerMeta = {
  group: ExpenseGroupSummary;
  members: readonly GroupMember[];
  guestClaimLinkGenerations: ReadonlyMap<string, number>;
  expenses: ReadonlyMap<string, LedgerExpenseRow>;
  versions: ReadonlyMap<string, ReadonlyMap<number, LedgerVersionRow>>;
  settlements: ReadonlyMap<string, LedgerSettlementRow>;
};

function contentAt(
  contents: ContentVersions,
  expenseId: string,
  versionNo: number,
): ContentV1 | null {
  return contents.get(expenseId)?.get(versionNo) ?? null;
}

function versionRowAt(
  meta: LedgerMeta,
  expenseId: string,
  versionNo: number,
): LedgerVersionRow | null {
  return meta.versions.get(expenseId)?.get(versionNo) ?? null;
}

function moneyForVersion(
  meta: LedgerMeta,
  expenseId: string,
  versionNo: number,
  current: ExpenseCurrentVersion | null,
): MoneyV1 | null {
  if (current !== null && versionNo === current.versionNo) return current.money;
  return versionRowAt(meta, expenseId, versionNo)?.money ?? null;
}

function previousValidVersionNo(entry: ExpenseFoldEntry, versionNo: number): number | null {
  let previous: number | null = null;
  for (const record of entry.versions) {
    if (
      record.valid &&
      record.versionNo < versionNo &&
      (previous === null || record.versionNo > previous)
    ) {
      previous = record.versionNo;
    }
  }
  return previous;
}

function byCreatedAtDescIdDesc(
  a: { id: string; createdAt: string },
  b: { id: string; createdAt: string },
): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
  if (a.id !== b.id) return a.id < b.id ? 1 : -1;
  return 0;
}

function payloadOf(money: MoneyV1, content: ContentV1): ExpensePayload {
  return {
    items: content.items.map((item) => ({
      description: item.description,
      quantityMilliunits: item.quantityMilliunits,
      unitPriceCents: item.unitPriceCents,
      totalPriceCents: item.totalPriceCents,
      ...(item.icon === null ? {} : { icon: item.icon }),
    })),
    participants: money.participants.map((participant) =>
      participant.kind === "user"
        ? { kind: "user" as const, userId: participant.userId }
        : {
            kind: "guest" as const,
            guestId: participant.guestId,
            displayName: participant.displayName,
          },
    ),
    shares: [...money.shares],
    payers: money.payers.map((payer) => ({ ...payer })),
    itemAssignments: content.itemAssignments?.map((row) => ({ ...row })) ?? null,
    splitMethod: content.splitMethod,
  };
}

function participantsOf(
  state: GroupLedgerState,
  money: MoneyV1,
  meta: LedgerMeta,
): Participant[] {
  const profiles = new Map(meta.members.map((member) => [member.userId, member.user]));
  const paid = new Array<number>(money.participants.length).fill(0);
  for (const payer of money.payers) {
    if (payer.participantIndex >= 0 && payer.participantIndex < paid.length) {
      paid[payer.participantIndex] += payer.amountCents;
    }
  }
  return money.participants.map((participant, index): Participant => {
    if (participant.kind === "user") {
      return {
        participantIndex: index,
        kind: "user",
        shareCents: money.shares[index] ?? 0,
        paidCents: paid[index],
        user: profiles.get(participant.userId) ?? null,
        guest: null,
      };
    }
    return {
      participantIndex: index,
      kind: "guest",
      shareCents: money.shares[index] ?? 0,
      paidCents: paid[index],
      user: null,
      guest: {
        id: participant.guestId,
        displayName: participant.displayName,
        claimedBy: state.guestClaims.get(participant.guestId) ?? null,
        claimLinkGeneration: meta.guestClaimLinkGenerations.get(participant.guestId) ?? 0,
      },
    };
  });
}

export function settlementsOf(state: GroupLedgerState, meta: LedgerMeta): Settlement[] {
  const rows: Settlement[] = [];
  for (const [settlementId, settlement] of state.settlements) {
    if (!settlement.valid || settlement.fromKind !== "user") continue;
    const row = meta.settlements.get(settlementId);
    const createdAt = row?.createdAt ?? "";
    rows.push({
      id: settlementId,
      operationId: settlement.operationId,
      groupId: state.groupId,
      fromUserId: settlement.fromId,
      toUserId: settlement.toUserId,
      amountCents: settlement.amountCents,
      status: settlement.voided ? "voided" : "confirmed",
      createdBy: settlement.authorId,
      createdAt,
      confirmedAt: createdAt,
      voidedAt: row?.voidedAt ?? null,
      voidedBy: row?.voidedBy ?? null,
    });
  }
  return rows.sort(byCreatedAtDescIdDesc);
}

/**
 * Content is paged, so a summary may exist before its decrypted content
 * does: title/merchant/occurredOn degrade to empty while `money` (always
 * downloaded) still drives type and totals. `expenseContentLoadedOf` tells
 * the UI which summaries have real content.
 */
export function expenseSummariesOf(
  state: GroupLedgerState,
  contents: ContentVersions,
  viewerId: string,
  meta: LedgerMeta,
): ExpenseSummary[] {
  const rows: ExpenseSummary[] = [];
  for (const [expenseId, entry] of state.expenses) {
    const current = entry.current;
    if (current === null) continue;
    const row = meta.expenses.get(expenseId);
    const content = contentAt(contents, expenseId, current.versionNo);
    const shares =
      current.lifecycle === "active"
        ? expenseShareOf(state, expenseId, viewerId)
        : { myShareCents: 0, myPaidCents: 0 };
    rows.push({
      id: expenseId,
      groupId: state.groupId,
      creatorId: entry.creatorId ?? row?.creatorId ?? "",
      status: current.lifecycle === "deleted" ? "deleted" : "active",
      occurredOn: content?.occurredOn ?? "",
      createdAt: row?.createdAt ?? "",
      versionNo: current.versionNo,
      title: content?.title ?? "",
      merchantName: content?.merchantName ?? null,
      expenseType: current.money.expenseType,
      totalCents: current.money.totalCents,
      myShareCents: shares.myShareCents,
      myPaidCents: shares.myPaidCents,
      participantCount: current.money.participants.length,
    });
  }
  return rows.sort(byCreatedAtDescIdDesc);
}

export function expenseContentLoadedOf(
  state: GroupLedgerState,
  contents: ContentVersions,
): Map<string, boolean> {
  const loaded = new Map<string, boolean>();
  for (const [expenseId, entry] of state.expenses) {
    const current = entry.current;
    loaded.set(
      expenseId,
      current !== null && contentAt(contents, expenseId, current.versionNo) !== null,
    );
  }
  return loaded;
}

export function expenseDetailOf(
  state: GroupLedgerState,
  contents: ContentVersions,
  expenseId: string,
  viewerId: string,
  meta: LedgerMeta,
): ExpenseDetail | null {
  const entry = state.expenses.get(expenseId);
  const current = entry?.current ?? null;
  if (entry === undefined || current === null) return null;
  const currentContent = contentAt(contents, expenseId, current.versionNo);
  if (currentContent === null) return null;
  const row = meta.expenses.get(expenseId);
  const status = current.lifecycle === "deleted" ? "deleted" : "active";

  const versions: ExpenseVersion[] = [];
  const validRecords = [...entry.versions]
    .filter((record) => record.valid)
    .sort((a, b) => b.versionNo - a.versionNo);
  for (const record of validRecords) {
    const money = moneyForVersion(meta, expenseId, record.versionNo, current);
    const content = contentAt(contents, expenseId, record.versionNo);
    const versionRow = versionRowAt(meta, expenseId, record.versionNo);
    if (money === null || content === null || versionRow === null) continue;
    const previousNo = previousValidVersionNo(entry, record.versionNo);
    const previousMoney = previousNo === null ? null : moneyForVersion(meta, expenseId, previousNo, current);
    const previousContent = previousNo === null ? null : contentAt(contents, expenseId, previousNo);
    versions.push({
      expenseId,
      versionNo: record.versionNo,
      authorId: versionRow.authorId,
      createdAt: versionRow.createdAt,
      occurredOn: content.occurredOn,
      title: content.title,
      merchantName: content.merchantName,
      expenseType: money.expenseType,
      totalCents: money.totalCents,
      serviceFeeBasisPoints: content.serviceFeeBasisPoints,
      fixedFeeCents: content.fixedFeeCents,
      payload: payloadOf(money, content),
      changeSummary:
        previousNo !== null && previousMoney !== null && previousContent !== null
          ? buildChangeSummary(
              { money: previousMoney, title: previousContent.title },
              { money, title: content.title },
            )
          : null,
    });
  }

  const expense: ExpenseRecord = {
    id: expenseId,
    groupId: state.groupId,
    creatorId: entry.creatorId ?? row?.creatorId ?? "",
    status,
    currentVersionNo: current.versionNo,
    occurredOn: currentContent.occurredOn,
    createdAt: row?.createdAt ?? "",
    deletedAt: status === "deleted" ? (row?.deletedAt ?? null) : null,
    deletedBy:
      status === "deleted"
        ? (versionRowAt(meta, expenseId, current.versionNo)?.authorId ?? null)
        : null,
  };

  const currentVersion = versions.find((version) => version.versionNo === current.versionNo);
  if (currentVersion === undefined) return null;
  return {
    expense,
    current: currentVersion,
    versions,
    participants: participantsOf(state, current.money, meta),
    group: meta.group,
  };
}

export function groupSpendingOf(state: GroupLedgerState, meta: LedgerMeta): GroupSpending {
  const profiles = new Map(meta.members.map((member) => [member.userId, member.user]));
  const fold = groupSpendingFoldOf(state);
  return {
    totalCents: fold.totalCents,
    participants: fold.participants.map((row) => {
      if (row.kind !== "user") return row;
      // Rows keep their place even when the members read has no profile for
      // an id; a blank profile renders empty instead of dropping the totals.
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

export function guestsOf(state: GroupLedgerState): GroupGuest[] {
  const guests: GroupGuest[] = [];
  for (const [guestId, expenseId] of state.guestOwners) {
    if (state.guestClaims.has(guestId)) continue;
    const entry = state.expenses.get(expenseId);
    const current = entry?.current ?? null;
    if (current === null || current.lifecycle !== "active") continue;
    const participant = current.money.participants.find(
      (candidate) => candidate.kind === "guest" && candidate.guestId === guestId,
    );
    if (participant === undefined || participant.kind !== "guest") continue;
    guests.push({ id: guestId, displayName: participant.displayName, expenseId });
  }
  return guests.sort((a, b) => (a.id < b.id ? -1 : 1));
}

export function expenseValidityOf(
  state: GroupLedgerState,
  expenseId: string,
): { invalidLatest: boolean; unsupported: boolean } {
  const entry = state.expenses.get(expenseId);
  return {
    invalidLatest: entry?.invalidLatest ?? false,
    unsupported: entry?.unsupported ?? false,
  };
}
