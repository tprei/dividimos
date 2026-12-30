import { fail, MAX_CLAIM_TICKS } from "@/rooms/domain/claim-ticks";
import { parseExpenseCents, MAX_EXPENSE_CENTS } from "@/shared/kernel/cents";
import type { ExpenseMoneyIssue } from "@/shared/kernel/money-issue";
import type { ValidationResult } from "@/shared/kernel/result";

/**
 * Allocate one item's cents across its claims with the largest-remainder
 * algorithm: `base_i = floor(totalCents * ticks_i / sum(ticks))` in `bigint`,
 * leftover cents one each by descending exact remainder. Ties go round the
 * table: they start at the ordinal that `centsBefore`, the sum of the lines
 * above, stops at, so people who share many lines end within a cent of each
 * other and nobody's amount moves when someone else takes another line. Rows
 * return in ascending ordinal order (then input order — the comparator is
 * explicit because the ES2017 target does not guarantee sort stability), one
 * per claim. Ticks one apart are an even split of a line they do not divide,
 * so they weigh the same.
 *
 * The weight denominator is the sum of the supplied ticks, so the caller MUST
 * pass a complete claim set — ticks summing to the item capacity
 * `quantityMilliunits * ROOM_TICKS_PER_MILLIUNIT` — or the whole line is
 * silently split among the partial claims. `buildAssignmentExpense` verifies
 * exact capacity equality before calling.
 *
 * Unlike `allocateByWeights`, weights are raw ticks validated against the tick
 * capacity bound, never the per-expense cent cap.
 */
export function allocateAssignmentItemCents(
  totalCents: number,
  claims: readonly { participantId: string; ordinal: number; ticks: number }[],
  centsBefore = 0,
): ValidationResult<readonly { participantId: string; amountCents: number }[], ExpenseMoneyIssue> {
  if (claims.length === 0) {
    return fail({ code: "invalid_allocation_weights", reason: "no_entities" });
  }
  const totalResult = parseExpenseCents(totalCents, "allow");
  if (!totalResult.ok) {
    return fail(
      totalResult.issue.code === "invalid_cents"
        ? { code: "invalid_cents", path: ["totalCents"] }
        : { code: "amount_out_of_range", path: ["totalCents"] },
    );
  }
  for (let i = 0; i < claims.length; i++) {
    const claim = claims[i];
    if (
      typeof claim.participantId !== "string" ||
      claim.participantId.length === 0
    ) {
      return fail({
        code: "invalid_cents",
        path: ["claims", i, "participantId"],
      });
    }
    if (!Number.isSafeInteger(claim.ordinal) || claim.ordinal < 0) {
      return fail({ code: "invalid_cents", path: ["claims", i, "ordinal"] });
    }
    if (!Number.isSafeInteger(claim.ticks) || claim.ticks < 0) {
      return fail({ code: "invalid_cents", path: ["claims", i, "ticks"] });
    }
    if (claim.ticks > MAX_CLAIM_TICKS) {
      return fail({
        code: "amount_out_of_range",
        path: ["claims", i, "ticks"],
      });
    }
  }
  const seenIds = new Set<string>();
  for (let i = 0; i < claims.length; i++) {
    if (seenIds.has(claims[i].participantId)) {
      return fail({
        code: "invalid_cents",
        path: ["claims", i, "participantId"],
      });
    }
    seenIds.add(claims[i].participantId);
  }
  const ordered = claims
    .map((claim, index) => ({ claim, index }))
    .sort((a, b) =>
      a.claim.ordinal === b.claim.ordinal
        ? a.index - b.index
        : a.claim.ordinal < b.claim.ordinal
          ? -1
          : 1,
    );
  if (totalCents === 0) {
    return {
      ok: true,
      value: Object.freeze(
        ordered.map(({ claim }) => ({
          participantId: claim.participantId,
          amountCents: 0,
        })),
      ),
    };
  }
  const held = ordered.flatMap(({ claim }) => (claim.ticks > 0 ? [claim.ticks] : []));
  if (held.length === 0) {
    return fail({ code: "invalid_allocation_weights", reason: "zero_weight" });
  }
  const even = Math.max(...held) - Math.min(...held) <= 1;
  const weights = ordered.map(({ claim }) => BigInt(even ? Math.min(claim.ticks, 1) : claim.ticks));
  const weightSum = weights.reduce((sum, weight) => sum + weight, BigInt(0));
  const totalBig = BigInt(totalCents);
  const bases: bigint[] = [];
  const remainders: bigint[] = [];
  let baseSum = BigInt(0);
  for (const weight of weights) {
    const product = totalBig * weight;
    const base = product / weightSum;
    bases.push(base);
    remainders.push(product - base * weightSum);
    baseSum += base;
  }
  const toDistribute = Number(totalBig - baseSum);
  const order = remainders
    .map((remainder, index) => {
      const tied = remainders.flatMap((other, at) => (other === remainder ? [at] : []));
      const turn = (tied.indexOf(index) - (centsBefore % tied.length) + tied.length) % tied.length;
      return { remainder, index, turn };
    })
    .sort((a, b) =>
      a.remainder === b.remainder
        ? a.turn - b.turn
        : a.remainder > b.remainder
          ? -1
          : 1,
    );
  const amounts = bases.map((base) => Number(base));
  for (let k = 0; k < toDistribute; k++) {
    amounts[order[k].index] += 1;
  }
  for (const amount of amounts) {
    if (amount > (MAX_EXPENSE_CENTS as number)) {
      return fail({ code: "amount_out_of_range", path: [] });
    }
  }
  return {
    ok: true,
    value: Object.freeze(
      ordered.map(({ claim }, i) => ({
        participantId: claim.participantId,
        amountCents: amounts[i],
      })),
    ),
  };
}
