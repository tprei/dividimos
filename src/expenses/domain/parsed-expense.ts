/** Someone named in a spoken or typed expense, matched to a known member. */
export interface ParsedParticipant {
  /** The name as the user said or typed it. */
  spokenName: string;
  /** The matched member's handle, or null if no match found. */
  matchedHandle: string | null;
  /** How confident the match is. */
  confidence: "high" | "medium" | "low";
}

export interface ParsedItem {
  description: string;
  quantity: number;
  unitPriceCents: number;
  totalCents: number;
}

/** What the model understood from a recording. */
export interface SpokenExpense {
  /** Expense title / description. */
  title: string;
  /** Total amount in centavos. 0 if not mentioned. */
  amountCents: number;
  /** Detected expense type. */
  expenseType: "single_amount" | "itemized";
  /** Line items (only for itemized expenses). */
  items: ParsedItem[];
  /** Participants mentioned by name. */
  participants: ParsedParticipant[];
  /** Merchant / establishment name, if mentioned. */
  merchantName: string | null;
}

/** A known group member passed as context for name resolution. */
export interface MemberContext {
  handle: string;
  name: string;
}

/**
 * One participant's exact share of a custom split, keyed by handle
 * ("SELF" for the sender, or an exact conversation-member handle).
 * Never a percentage, ratio, or decimal amount.
 */
export interface TypedExpenseShare {
  participantHandle: string;
  shareAmountCents: number;
}

/** What the model understood from a chat message. */
export interface TypedExpense {
  /** Expense title / description. */
  title: string;
  /** Total amount in centavos. 0 if not mentioned. */
  amountCents: number;
  /** Detected expense type. */
  expenseType: "single_amount" | "itemized";
  /** How to split the expense. */
  splitType: "equal" | "custom";
  /**
   * Exact per-participant cent shares. Always `[]` for "equal" — equal
   * splits are computed from amountCents, never from this array. For
   * "custom", either exactly two structurally valid rows (one per DM
   * participant) or `[]` when the provider could not determine exact
   * cents; an empty custom array is edit-only and must never be silently
   * treated as an equal split by any downstream consumer.
   */
  allocations: TypedExpenseShare[];
  /** Line items (only for itemized expenses). */
  items: ParsedItem[];
  /** Participants mentioned by name. */
  participants: ParsedParticipant[];
  /** Handle of the person who paid, or null if ambiguous/not mentioned. */
  payerHandle: string | null;
  /** Merchant / establishment name, if mentioned. */
  merchantName: string | null;
  /** Overall confidence in the parse result. */
  confidence: "high" | "medium" | "low";
}
