import type { Settlement } from "@/ledger/domain/settlement-record";
import type { ChargePage, Charge } from "@/settlements/domain/charge";
import type { CopiedPix } from "@/settlements/domain/copied-pix";
import type { OwnPixStatus } from "@/settlements/domain/pix-key";
import type { PageCursor } from "@/shared/kernel/page";

export interface SettlementsState {
  /**
   * Authoritative per-settlement reads, keyed by settlement id. Runtime only:
   * never persisted, cleared by reset(), and pruned with the owning group.
   */
  settlementDetails: Record<string, Settlement>;
  vendorCharges: Charge[];
  /** Server-owned charge history metadata: cursor, totals and today's sum. */
  chargeSummary: {
    cursor: PageCursor | null;
    complete: boolean;
    total: number | null;
    receivedCount: number | null;
    receivedTodayCents: number | null;
  };
  /** Own Pix key status as this device knows it. Runtime only, set by the sync layer. */
  ownPix: OwnPixStatus;
  /** Copied Pix codes waiting for "Já paguei", newest first. */
  copiedPix: CopiedPix[];
}

export const initialSettlements: SettlementsState = {
  settlementDetails: {},
  vendorCharges: [],
  chargeSummary: {
    cursor: null,
    complete: false,
    total: null,
    receivedCount: null,
    receivedTodayCents: null,
  },
  ownPix: { kind: "loading" },
  copiedPix: [],
};

/** Void is terminal: a later confirmed read must not resurrect a payment the store already holds as Desfeito. */
export function withSettlementDetail(state: SettlementsState, settlement: Settlement): Partial<SettlementsState> {
  const cached = state.settlementDetails[settlement.id];
  if (cached !== undefined && cached.status === "voided" && settlement.status !== "voided") return {};
  return { settlementDetails: { ...state.settlementDetails, [settlement.id]: settlement } };
}

export function settlementsWithoutGroup(
  state: SettlementsState,
  groupId: string,
): Pick<SettlementsState, "settlementDetails"> {
  return {
    settlementDetails: Object.fromEntries(
      Object.entries(state.settlementDetails).filter(([, settlement]) => settlement.groupId !== groupId),
    ),
  };
}

export function withChargePage(state: SettlementsState, page: ChargePage, reset: boolean): Partial<SettlementsState> {
  const rows = reset ? [] : state.vendorCharges;
  const known = new Set(rows.map((charge) => charge.id));
  return {
    vendorCharges: [...rows, ...page.charges.filter((charge) => !known.has(charge.id))],
    chargeSummary: {
      ...state.chargeSummary,
      cursor: page.nextCursor,
      complete: page.complete,
      total: page.total,
      receivedCount: page.receivedCount,
    },
  };
}

export function withCharge(state: SettlementsState, charge: Charge): Partial<SettlementsState> {
  const index = state.vendorCharges.findIndex((held) => held.id === charge.id);
  const previous = index === -1 ? undefined : state.vendorCharges[index];
  const chargeSummary = chargeSummaryAfterUpsert(state.chargeSummary, previous, charge);
  if (index === -1) return { vendorCharges: [charge, ...state.vendorCharges], chargeSummary };
  const vendorCharges = [...state.vendorCharges];
  vendorCharges[index] = charge;
  return { vendorCharges, chargeSummary };
}

// Moves the server's counts by what this device changed, until the next page lands. Only a charge
// recorded here (new and pending) adds to the total: one first seen as received was counted when it
// was recorded. A count the server has not reported stays null, and the header falls back to the rows.
function chargeSummaryAfterUpsert(
  summary: SettlementsState["chargeSummary"],
  previous: Charge | undefined,
  next: Charge,
): SettlementsState["chargeSummary"] {
  const recorded = previous === undefined && next.status === "pending";
  const receivedDelta = (next.status === "received" ? 1 : 0) - (previous?.status === "received" ? 1 : 0);
  return {
    ...summary,
    total: recorded && summary.total !== null ? summary.total + 1 : summary.total,
    receivedCount: summary.receivedCount === null ? null : summary.receivedCount + receivedDelta,
  };
}
