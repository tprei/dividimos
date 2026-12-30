import fc from "fast-check";
import { beforeAll, describe, expect, it } from "vitest";

import { generateSymmetricKeyBytes, importAeadKey } from "@/keys/infrastructure/encryption";
import { generateIdentityKeyPair, importSigningKey } from "@/keys/infrastructure/signing";
import { allocateByWeights, allocateEvenly } from "@/shared/kernel/allocation";
import { computeServiceFeeCents } from "@/shared/kernel/service-fee";
import { type ExpenseCents } from "@/shared/kernel/cents";
import { type ExpenseMoneyIssue } from "@/shared/kernel/money-issue";
import { type ValidationResult } from "@/shared/kernel/result";
import { buildFactPayloads, checkContentAgainstMoney } from "@/ledger/domain/build-facts";
import { decodeContent, encodeContent } from "@/ledger/domain/fact-codec";
import {
  type ExpenseVersionMetadata,
  openExpenseContent,
  openExpenseMoney,
  type SealedExpenseVersion,
  sealExpenseVersion,
} from "@/ledger/infrastructure/fact-envelope";
import { foldGroupLedger } from "@/ledger/domain/fold";
import type { DecryptedMembership, ExpenseContent, MoneyV1 } from "@/ledger/domain/facts";
import { validateExpenseVersion } from "@/ledger/domain/fact-rules";
import { propertyConfig } from "@/test/property";
import type { ExpenseHeader, ExpensePayload } from "@/ledger/domain/expense-record";

const MAX_TOTAL_CENTS = 99_999_999;

function unwrap(result: ValidationResult<readonly ExpenseCents[], ExpenseMoneyIssue>): number[] {
  if (!result.ok) {
    throw new Error(`allocation failed: ${JSON.stringify(result.issue)}`);
  }
  return result.value.map((value) => value as number);
}

function unwrapCents(result: ValidationResult<ExpenseCents, ExpenseMoneyIssue>): number {
  if (!result.ok) {
    throw new Error(`fee computation failed: ${JSON.stringify(result.issue)}`);
  }
  return result.value as number;
}

const USER_IDS = Array.from({ length: 6 }, () => crypto.randomUUID());
const GROUP_ID = crypto.randomUUID();
const EXPENSE_ID = crypto.randomUUID();

function membershipFacts(): DecryptedMembership[] {
  return USER_IDS.map((userId, index): DecryptedMembership => ({
    kind: "membership",
    seq: index + 1,
    groupId: GROUP_ID,
    userId,
    change: "accepted",
    createdAt: "2026-09-01T00:00:00.000Z",
  }));
}

const GROUP_STATE = foldGroupLedger(GROUP_ID, membershipFacts());

interface ExpenseKeys {
  publicRaw: Uint8Array;
  signingKey: CryptoKey;
  epochKey: CryptoKey;
}

async function createKeys(): Promise<ExpenseKeys> {
  const identity = await generateIdentityKeyPair();
  return {
    publicRaw: identity.publicRaw,
    signingKey: await importSigningKey(identity.privatePkcs8),
    epochKey: await importAeadKey(generateSymmetricKeyBytes()),
  };
}

let keys: ExpenseKeys;

function headerOf(
  expenseType: ExpenseHeader["expenseType"],
  totalCents: number,
  serviceFeeBasisPoints = 0,
  fixedFeeCents = 0,
  discountCents = 0,
): ExpenseHeader {
  return {
    occurredOn: "2026-09-26",
    title: "Conta",
    merchantName: null,
    expenseType,
    totalCents,
    serviceFeeBasisPoints,
    fixedFeeCents,
    discountCents,
  };
}

function buildOk(
  header: ExpenseHeader,
  payload: ExpensePayload,
): { money: MoneyV1; content: ExpenseContent } {
  const built = buildFactPayloads({
    header,
    payload,
    mintGuestId: () => crypto.randomUUID(),
    assignmentRoomId: null,
  });
  if (!built.ok) throw new Error(`fact build failed: ${JSON.stringify(built.issue)}`);
  return built.value;
}

async function sealVersion(money: MoneyV1, content: ExpenseContent): Promise<SealedExpenseVersion> {
  const participantUserIds = money.participants.flatMap((p) =>
    p.kind === "user" ? [p.userId] : [],
  );
  const metadata: ExpenseVersionMetadata = {
    kind: "expense_version",
    seq: 7,
    groupId: GROUP_ID,
    expenseId: EXPENSE_ID,
    versionNo: 1,
    authorId: participantUserIds[0],
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: 1,
    lifecycle: "active",
    participantUserIds,
    guestIds: money.participants.flatMap((p) => (p.kind === "guest" ? [p.guestId] : [])),
    createdAt: "2026-09-26T12:00:00.000Z",
  };
  return sealExpenseVersion({
    metadata,
    money,
    content,
    epochKey: keys.epochKey,
    signingKey: keys.signingKey,
    prevHash: new Uint8Array(32),
  });
}

async function openAndValidate(sealed: SealedExpenseVersion) {
  const fact = await openExpenseMoney(sealed, keys.epochKey, keys.publicRaw);
  const content = await openExpenseContent(sealed, sealed.contentCt, keys.epochKey);
  return {
    validation: validateExpenseVersion(GROUP_STATE, fact),
    displayMatches: fact.money !== null && checkContentAgainstMoney(content, fact.money),
  };
}

interface ItemizedCase {
  payload: ExpensePayload;
  totalCents: number;
  feeBps: number;
  fixedFeeCents: number;
  discountCents: number;
  /** The shares with the fixed fee charged to everyone, and only to who has an item. */
  validShares: [number[], number[]];
}

/**
 * Builds an itemized bill the way rooms and the bill store do: per-item
 * assignments split evenly across a subset, the service fee spread by item
 * subtotal, the discount taken off by item subtotal, and the fixed fee spread
 * evenly among everyone (rooms) or among who has an item (the bill store).
 */
function itemizedCase(userIds: readonly string[]): fc.Arbitrary<ItemizedCase> {
  return fc
    .record({
      participantCount: fc.integer({ min: 2, max: Math.min(6, userIds.length) }),
      items: fc.array(
        fc.record({
          quantityMilliunits: fc.integer({ min: 1, max: 10_000 }),
          unitPriceCents: fc.integer({ min: 1, max: 200_000 }),
          assignMask: fc.integer({ min: 1, max: 63 }),
        }),
        { minLength: 1, maxLength: 8 },
      ),
      feeBps: fc.constantFrom(0, 1, 57, 1000, 9999, 10_000),
      fixedFeeCents: fc.constantFrom(0, 1, 7, 999),
      fixedFeeRule: fc.constantFrom(0, 1),
      discountPercent: fc.constantFrom(0, 1, 14, 50, 100),
      payerCount: fc.integer({ min: 1, max: 3 }),
    })
    .map(({
      participantCount, items, feeBps, fixedFeeCents, fixedFeeRule, discountPercent, payerCount,
    }): ItemizedCase => {
      const participants = userIds.slice(0, participantCount);
      const lines = items.map((item) => ({
        description: "Item",
        quantityMilliunits: item.quantityMilliunits,
        unitPriceCents: item.unitPriceCents,
        totalPriceCents: Math.floor((item.quantityMilliunits * item.unitPriceCents + 500) / 1000),
        assignedTo: participants
          .map((_, index) => index)
          .filter((index) => ((item.assignMask >> index) & 1) === 1),
      }));

      const itemAssignments = lines.flatMap((line, itemIndex) => {
        const targets = line.assignedTo.length > 0 ? line.assignedTo : [0];
        const split = unwrap(allocateEvenly(line.totalPriceCents, targets.length));
        return targets.map((participantIndex, slot) => ({
          itemIndex,
          participantIndex,
          amountCents: split[slot],
        }));
      });

      const subtotals = participants.map((_, index) =>
        itemAssignments
          .filter((assignment) => assignment.participantIndex === index)
          .reduce((sum, assignment) => sum + assignment.amountCents, 0),
      );
      const itemsSubtotal = subtotals.reduce((sum, value) => sum + value, 0);
      const serviceFeeCents = unwrapCents(computeServiceFeeCents(itemsSubtotal, feeBps));
      const feeShares =
        itemsSubtotal === 0
          ? participants.map(() => 0)
          : unwrap(allocateByWeights(serviceFeeCents, subtotals));
      const discountCents = Math.floor((itemsSubtotal * discountPercent) / 100);
      const discountShares = unwrap(allocateByWeights(discountCents, subtotals));
      const sharesCharging = (charged: readonly number[]) => {
        const fixedShares = unwrap(allocateEvenly(fixedFeeCents, charged.length));
        return participants.map((_, index) =>
          subtotals[index] - discountShares[index] + feeShares[index] +
            (charged.includes(index) ? fixedShares[charged.indexOf(index)] : 0),
        );
      };
      const everyone = participants.map((_, index) => index);
      const withItem = everyone.filter((index) => itemAssignments.some((row) => row.participantIndex === index));
      const validShares: ItemizedCase["validShares"] = [sharesCharging(everyone), sharesCharging(withItem)];

      const totalCents = itemsSubtotal + serviceFeeCents + fixedFeeCents - discountCents;
      const payers = Math.min(payerCount, participants.length);
      const paid = unwrap(allocateEvenly(totalCents, payers));

      return {
        totalCents,
        feeBps,
        fixedFeeCents,
        discountCents,
        validShares,
        payload: {
          items: lines.map((line) => ({
            description: line.description,
            quantityMilliunits: line.quantityMilliunits,
            unitPriceCents: line.unitPriceCents,
            totalPriceCents: line.totalPriceCents,
          })),
          participants: participants.map((userId) => ({ kind: "user", userId })),
          shares: validShares[fixedFeeRule],
          payers: paid.map((amountCents, participantIndex) => ({
            participantIndex,
            amountCents,
          })),
          itemAssignments,
        },
      };
    })
    .filter(
      (value) =>
        value.totalCents >= 1 &&
        value.totalCents <= MAX_TOTAL_CENTS &&
        value.payload.items.every((item) => item.totalPriceCents >= 1) &&
        value.payload.payers.every((payer) => payer.amountCents >= 1),
    );
}

describe("expense payload parity through the fact pipeline", () => {
  beforeAll(async () => {
    keys = await createKeys();
  });

  it("accepts exactly the itemized shares the TypeScript allocators produce", async () => {
    await fc.assert(
      fc.asyncProperty(
        itemizedCase(USER_IDS),
        async ({ payload, totalCents, feeBps, fixedFeeCents, discountCents }) => {
          const { money, content } = buildOk(
            headerOf("itemized", totalCents, feeBps, fixedFeeCents, discountCents),
            payload,
          );
          const { validation, displayMatches } = await openAndValidate(
            await sealVersion(money, content),
          );
          expect(validation).toEqual({ ok: true });
          expect(displayMatches).toBe(true);
        },
      ),
      propertyConfig(150),
    );
  });

  it("accepts a share split that drifts from the item assignments and flags it only in display", async () => {
    await fc.assert(
      fc.asyncProperty(
        itemizedCase(USER_IDS),
        fc.nat({ max: 100 }),
        async ({ payload, totalCents, feeBps, fixedFeeCents, discountCents, validShares }, pick) => {
          const count = payload.shares.length;
          const donor = pick % count;
          const receiver = (donor + 1) % count;
          fc.pre(payload.shares[donor] >= 1);

          const shares = [...payload.shares];
          shares[donor] -= 1;
          shares[receiver] += 1;
          fc.pre(!validShares.some((valid) => valid.every((cents, index) => cents === shares[index])));

          const { money, content } = buildOk(
            headerOf("itemized", totalCents, feeBps, fixedFeeCents, discountCents),
            { ...payload, shares },
          );
          const { validation, displayMatches } = await openAndValidate(
            await sealVersion(money, content),
          );
          expect(validation).toEqual({ ok: true });
          expect(displayMatches).toBe(false);
        },
      ),
      propertyConfig(150),
    );
  });

  it("accepts a fixed fee that drifts from the total and flags it only in display", async () => {
    await fc.assert(
      fc.asyncProperty(
        itemizedCase(USER_IDS),
        async ({ payload, totalCents, feeBps, fixedFeeCents, discountCents }) => {
          const { money, content } = buildOk(
            headerOf("itemized", totalCents, feeBps, fixedFeeCents + 1, discountCents),
            payload,
          );
          const { validation, displayMatches } = await openAndValidate(
            await sealVersion(money, content),
          );
          expect(validation).toEqual({ ok: true });
          expect(displayMatches).toBe(false);
        },
      ),
      propertyConfig(150),
    );
  });

  it("accepts an evenly split single amount and rejects a short share", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 2, max: 6 }),
        fc.integer({ min: 8, max: MAX_TOTAL_CENTS }),
        async (participantCount, totalCents) => {
          const shares = unwrap(allocateEvenly(totalCents, participantCount));
          const payload: ExpensePayload = {
            items: [],
            participants: USER_IDS.slice(0, participantCount).map((userId) => ({
              kind: "user",
              userId,
            })),
            shares,
            payers: [{ participantIndex: 0, amountCents: totalCents }],
            itemAssignments: null,
          };
          const header = headerOf("single_amount", totalCents);

          const { money, content } = buildOk(header, payload);
          const { validation, displayMatches } = await openAndValidate(
            await sealVersion(money, content),
          );
          expect(validation).toEqual({ ok: true });
          expect(displayMatches).toBe(true);

          const short = [...shares];
          short[0] -= 1;
          expect(
            buildFactPayloads({
              header,
              payload: { ...payload, shares: short },
              mintGuestId: () => crypto.randomUUID(),
              assignmentRoomId: null,
            }),
          ).toEqual({ ok: false, issue: { code: "invalid_fact", path: ["shares"] } });

          const tampered = await sealVersion({ ...money, shares: short }, content);
          expect((await openAndValidate(tampered)).validation).toEqual({
            ok: false,
            reason: "money_invalid",
          });
        },
      ),
      propertyConfig(150),
    );
  });

  it("rejects non-canonical item numbers on every field alike", () => {
    const fields = ["quantityMilliunits", "unitPriceCents", "totalPriceCents"] as const;
    const { content } = buildOk(headerOf("itemized", 100), {
      items: [
        { description: "Item", quantityMilliunits: 1000, unitPriceCents: 100, totalPriceCents: 100 },
      ],
      participants: [{ kind: "user", userId: USER_IDS[0] }],
      shares: [100],
      payers: [{ participantIndex: 0, amountCents: 100 }],
      itemAssignments: [{ itemIndex: 0, participantIndex: 0, amountCents: 100 }],
    });
    const json = encodeContent(content);
    for (const field of fields) {
      const value = content.items[0][field];
      const tampered = json.replace(`"${field}":${value}`, `"${field}":${value}.0`);
      expect(decodeContent(tampered)).toMatchObject({
        ok: false,
        issue: { code: "invalid_fact", path: [] },
      });
    }
  });
});
