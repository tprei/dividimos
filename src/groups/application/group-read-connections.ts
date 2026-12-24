import type { ExpenseReadHealth } from "@/ledger/domain/expense-record";
import type { GroupLedgerState } from "@/lib/ledger/facts/fold";
import { connection } from "@/shared/kernel/connection";

/** A read that published a group's money. */
export interface PublishedGroupRead {
  groupId: string;
  /** The confirmed fold it published. */
  state: GroupLedgerState;
  /** What the store knew about each expense before it. */
  previousHealth: Readonly<Record<string, ExpenseReadHealth>>;
}

export const groupRefreshStarted = connection<[groupId: string], void>("groupRefreshStarted");
export const groupMoneyPublished = connection<[read: PublishedGroupRead], void>("groupMoneyPublished");
export const groupHasNewEvents = connection<[groupId: string], void>("groupHasNewEvents");
