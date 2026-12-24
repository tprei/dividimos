import type { ExpenseCents } from "@/shared/kernel/cents";
import type { ValidationResult } from "@/shared/kernel/result";
import { JsonObject } from "@/shared/kernel/wire";
import type { ExpenseAllocationInput, ExpenseAllocationIssue } from "./allocation-summary";

/** Where each person sits in the participant order, and the share they were given. */
export type AllocationPeople = Readonly<{
  positionByKey: ReadonlyMap<string, number>;
  shareByPosition: ReadonlyMap<number, ExpenseCents>;
}>;

type PersonId = { kind: "user" | "guest"; id: string };
type ShareRow = { id: string; cents: ExpenseCents };
type IdentityReason = Extract<ExpenseAllocationIssue, { code: "invalid_allocation_identity" }>["reason"];

function identityIssue(path: readonly (string | number)[], reason: IdentityReason) {
  return { ok: false, issue: { code: "invalid_allocation_identity", path, reason } } as const;
}

function personIdOf(entry: unknown): (PersonId & { fieldCount: number }) | null {
  const parsed = JsonObject.safeParse(entry);
  if (!parsed.success) return null;
  const { kind, userId, guestLocalId } = parsed.data;
  if (kind !== "user" && kind !== "guest") return null;
  const id = kind === "user" ? userId : guestLocalId;
  if (typeof id !== "string" || id.length === 0) return null;
  return { kind, id, fieldCount: Object.keys(parsed.data).length };
}

export function participantKeyOf(entry: unknown): string | null {
  const person = personIdOf(entry);
  return person === null ? null : `${person.kind}:${person.id}`;
}

function matchShares(
  positions: ReadonlyMap<string, number>,
  rows: readonly ShareRow[],
  field: "shares" | "guestShares",
  reason: "share" | "guest_share",
): ValidationResult<[number, ExpenseCents][], ExpenseAllocationIssue> {
  const centsById = new Map<string, ExpenseCents>();
  for (const [index, { id, cents }] of rows.entries()) {
    if (!positions.has(id) || centsById.has(id)) return identityIssue([field, index], reason);
    centsById.set(id, cents);
  }
  const matched: [number, ExpenseCents][] = [];
  for (const [id, position] of positions) {
    const cents = centsById.get(id);
    if (cents === undefined) return identityIssue(["participantOrder", position], reason);
    matched.push([position, cents]);
  }
  return { ok: true, value: matched };
}

function payerIssue(
  payers: ExpenseAllocationInput["payers"],
  users: ReadonlyMap<string, number>,
): ReturnType<typeof identityIssue> | { ok: false; issue: ExpenseAllocationIssue } | null {
  const seen = new Set<string>();
  for (const [payerIndex, { userId }] of payers.entries()) {
    if (typeof userId !== "string" || userId.length === 0) return identityIssue(["payers", payerIndex], "payer");
    if (!users.has(userId)) return { ok: false, issue: { code: "ineligible_payer", payerIndex } };
    if (seen.has(userId)) return { ok: false, issue: { code: "duplicate_payer", payerIndex } };
    seen.add(userId);
  }
  return null;
}

/** Every participant has exactly one share and every payer is a registered participant. */
export function matchAllocationPeople(
  input: ExpenseAllocationInput,
): ValidationResult<AllocationPeople, ExpenseAllocationIssue> {
  const positionByKey = new Map<string, number>();
  const positions = { user: new Map<string, number>(), guest: new Map<string, number>() };
  for (const [index, entry] of input.participantOrder.entries()) {
    const person = personIdOf(entry);
    const key = participantKeyOf(entry);
    if (person === null || key === null || person.fieldCount !== 2 || positionByKey.has(key)) {
      return identityIssue(["participantOrder", index], "participant_order");
    }
    positionByKey.set(key, index);
    positions[person.kind].set(person.id, index);
  }

  const userRows = input.shares.map((row) => ({ id: row.userId, cents: row.shareAmountCents }));
  const userShares = matchShares(positions.user, userRows, "shares", "share");
  if (!userShares.ok) return userShares;
  const guestRows = input.guestShares.map((row) => ({ id: row.guestLocalId, cents: row.shareAmountCents }));
  const guestShares = matchShares(positions.guest, guestRows, "guestShares", "guest_share");
  if (!guestShares.ok) return guestShares;
  const invalidPayer = payerIssue(input.payers, positions.user);
  if (invalidPayer) return invalidPayer;

  return {
    ok: true,
    value: { positionByKey, shareByPosition: new Map([...userShares.value, ...guestShares.value]) },
  };
}
