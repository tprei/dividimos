import type { ExpenseReadHealth } from "@/ledger/domain/expense-record";
import type { GroupLedgerState } from "@/ledger/domain/fold";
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
/** A read ended with money older than the newest version of the group an answer brought. */
export const groupLeftBehind = connection<[groupId: string], void>("groupLeftBehind");
