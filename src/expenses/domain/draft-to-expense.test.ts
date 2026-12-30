import { describe, it, expect, beforeEach } from "vitest";
import { useDraftStore } from "@/expenses/application/draft-store";
import { buildExpensePayload, withoutBystanders } from "./draft-to-expense";
import { makeExpenseDetail, makeExpenseVersion, makeGuestParticipant, makeUserParticipant } from "@/test/fixtures";
import type { Person } from "@/people/domain/person";

const userAlice: Person = {
  id: "user-alice",
  handle: "alice",
  name: "Alice Silva",
  avatarUrl: null,
  isBot: false,
};

const userBob: Person = {
  id: "user-bob",
  handle: "bob",
  name: "Bob Santos",
  avatarUrl: null,
  isBot: false,
};

const userCarol: Person = {
  id: "user-carol",
  handle: "carol",
  name: "Carol Lima",
  avatarUrl: null,
  isBot: false,
};

describe("buildExpensePayload", () => {
  beforeEach(() => {
    useDraftStore.getState().reset();
  });

  it("returns incomplete_expense when expense is null", () => {
    const result = buildExpensePayload(useDraftStore.getState(), "2026-09-05");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issue).toEqual({ code: "incomplete_expense" });
  });

  it("returns incomplete_expense when total amount is 0", () => {
    const store = useDraftStore.getState();
    store.createExpense("Vazio", "single_amount");
    store.addParticipant(userAlice);

    const result = buildExpensePayload(useDraftStore.getState(), "2026-09-05");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issue).toEqual({ code: "incomplete_expense" });
  });

  it("builds an itemized expense with 10% fee correctly", () => {
    const store = useDraftStore.getState();
    store.createExpense("  Jantar Italiano  ", "itemized", "  Cantina do Zé  ");
    store.addParticipant(userAlice);
    store.addParticipant(userBob);

    store.addItem({
      description: "Pizza Margherita",
      quantity: 1000,
      unitPriceCents: 5000,
      totalPriceCents: 5000,
    });
    store.addItem({
      description: "Cerveja Artesanal",
      quantity: 2000,
      unitPriceCents: 1500,
      totalPriceCents: 3000,
    });

    const items = useDraftStore.getState().items;
    store.assignItemsEqually([items[0].id], [userAlice.id, userBob.id]);
    store.assignItemsEqually([items[1].id], [userBob.id]);

    const payerResult = store.setPayerFull(userAlice.id);
    expect(payerResult).toBeNull();

    const result = buildExpensePayload(useDraftStore.getState(), "2026-09-05");
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const { header, payload } = result.value;

    expect(header).toEqual({
      occurredOn: "2026-09-05",
      title: "Jantar Italiano",
      merchantName: "Cantina do Zé",
      expenseType: "itemized",
      totalCents: 8800,
      serviceFeeBasisPoints: 1000,
      fixedFeeCents: 0,
      discountCents: 0,
      receiptAccessKey: null,
    });

    expect(payload.items).toEqual([
      {
        description: "Pizza Margherita",
        quantityMilliunits: 1000,
        unitPriceCents: 5000,
        totalPriceCents: 5000,
      },
      {
        description: "Cerveja Artesanal",
        quantityMilliunits: 2000,
        unitPriceCents: 1500,
        totalPriceCents: 3000,
      },
    ]);

    expect(payload.participants).toEqual([
      { kind: "user", userId: "user-alice" },
      { kind: "user", userId: "user-bob" },
    ]);

    const sharesSum = payload.shares.reduce((sum, s) => sum + s, 0);
    expect(sharesSum).toBe(8800);
    expect(payload.shares).toEqual([2750, 6050]);

    expect(payload.payers).toEqual([{ participantIndex: 0, amountCents: 8800 }]);

    expect(payload.itemAssignments).not.toBeNull();
    if (!payload.itemAssignments) return;

    const item0Assignments = payload.itemAssignments.filter((a) => a.itemIndex === 0);
    const item0Total = item0Assignments.reduce((sum, a) => sum + a.amountCents, 0);
    expect(item0Total).toBe(5000);

    const item1Assignments = payload.itemAssignments.filter((a) => a.itemIndex === 1);
    const item1Total = item1Assignments.reduce((sum, a) => sum + a.amountCents, 0);
    expect(item1Total).toBe(3000);
  });
  it("includes the persisted receipt access key in the header", () => {
    const store = useDraftStore.getState();
    store.createExpense("Nota", "single_amount");
    store.updateExpense({ totalAmountInput: 1000 });
    store.addParticipant(userAlice);
    store.splitBillEqually([userAlice.id]);
    store.setPayerFull(userAlice.id);
    useDraftStore.setState({ receiptAccessKey: "12345678901234567890123456789012345678901234" });

    const result = buildExpensePayload(useDraftStore.getState(), "2026-09-05");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.header.receiptAccessKey).toBe("12345678901234567890123456789012345678901234");
  });

  it("handles guest participant with guestId null for locally added guests", () => {
    const store = useDraftStore.getState();
    store.createExpense("Almoço", "itemized");
    store.addParticipant(userAlice);
    const guestId = store.addGuest("Daniel");

    store.addItem({
      description: "Prato Executivo",
      quantity: 1000,
      unitPriceCents: 4000,
      totalPriceCents: 4000,
    });

    const items = useDraftStore.getState().items;
    store.assignItemsEqually([items[0].id], [userAlice.id, guestId]);
    store.setPayerFull(userAlice.id);

    const result = buildExpensePayload(useDraftStore.getState(), "2026-09-05");
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const { payload } = result.value;
    expect(payload.participants).toEqual([
      { kind: "user", userId: "user-alice" },
      { kind: "guest", guestId: null, displayName: "Daniel" },
    ]);

    expect(payload.shares).toEqual([2200, 2200]);
    expect(payload.shares.reduce((sum, s) => sum + s, 0)).toBe(4400);
  });

  it("retains persisted guest remoteId when hydrated from an expense detail", () => {
    const store = useDraftStore.getState();
    store.hydrateFromDetail(
      makeExpenseDetail({
        expense: { id: "exp-loaded", groupId: "group-1" },
        current: makeExpenseVersion({
          expenseId: "exp-loaded",
          title: "Passeio",
          expenseType: "single_amount",
          totalCents: 10000,
          serviceFeeBasisPoints: 0,
          payload: {
            items: [],
            participants: [
              { kind: "user", userId: "user-alice" },
              { kind: "guest", guestId: "uuid-guest-helena", displayName: "Helena" },
            ],
            shares: [5000, 5000],
            payers: [{ participantIndex: 0, amountCents: 10000 }],
            itemAssignments: null,
          },
        }),
        participants: [
          makeUserParticipant(0, 5000, 10000),
          makeGuestParticipant(1, 5000, {
            id: "uuid-guest-helena",
            displayName: "Helena",
            claimedBy: null,
            claimLinkGeneration: 0,
          }),
        ],
      }),
      [],
    );
    expect(useDraftStore.getState().expense?.id).toBe("exp-loaded");

    const result = buildExpensePayload(useDraftStore.getState(), "2026-09-05");
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const { payload } = result.value;
    expect(payload.participants).toEqual([
      { kind: "user", userId: "user-alice" },
      { kind: "guest", guestId: "uuid-guest-helena", displayName: "Helena" },
    ]);
    expect(payload.shares).toEqual([5000, 5000]);
  });

  it("keeps an icon key this build does not know when a scanned expense is reopened for editing", () => {
    useDraftStore.getState().hydrateFromDetail(
      makeExpenseDetail({
        expense: { id: "exp-scanned", groupId: "group-1" },
        current: makeExpenseVersion({
          expenseId: "exp-scanned",
          title: "Pizzaria",
          expenseType: "itemized",
          totalCents: 6000,
          serviceFeeBasisPoints: 0,
          payload: {
            items: [
              {
                description: "Calabresa G",
                quantityMilliunits: 1000,
                unitPriceCents: 5000,
                totalPriceCents: 5000,
                icon: "caviar",
              },
              { description: "Item manual", quantityMilliunits: 1000, unitPriceCents: 1000, totalPriceCents: 1000 },
            ],
            participants: [{ kind: "user", userId: "user-alice" }],
            shares: [6000],
            payers: [{ participantIndex: 0, amountCents: 6000 }],
            itemAssignments: [
              { itemIndex: 0, participantIndex: 0, amountCents: 5000 },
              { itemIndex: 1, participantIndex: 0, amountCents: 1000 },
            ],
          },
        }),
        participants: [makeUserParticipant(0, 6000, 6000)],
      }),
      [],
    );

    const result = buildExpensePayload(useDraftStore.getState(), "2026-09-05");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.payload.items.map((item) => item.icon)).toEqual(["caviar", undefined]);
  });

  it("builds a single_amount expense split equally", () => {
    const store = useDraftStore.getState();
    store.createExpense("Cinema", "single_amount");
    store.updateExpense({ totalAmountInput: 6000 });
    store.addParticipant(userAlice);
    store.addParticipant(userBob);
    store.addParticipant(userCarol);

    store.splitBillEqually([userAlice.id, userBob.id, userCarol.id]);
    store.setPayerFull(userAlice.id);

    const result = buildExpensePayload(useDraftStore.getState(), "2026-09-05");
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const { header, payload } = result.value;
    expect(header.totalCents).toBe(6000);
    expect(header.merchantName).toBeNull();
    expect(header.serviceFeeBasisPoints).toBe(0);
    expect(header.fixedFeeCents).toBe(0);
    expect(payload.items).toEqual([]);
    expect(payload.shares).toEqual([2000, 2000, 2000]);
    expect(payload.itemAssignments).toBeNull();
    expect(payload.payers).toEqual([{ participantIndex: 0, amountCents: 6000 }]);
  });

  it("builds a single_amount expense split by percentage", () => {
    const store = useDraftStore.getState();
    store.createExpense("Corrida de App", "single_amount", "Uber");
    store.updateExpense({ totalAmountInput: 10000 });
    store.addParticipant(userAlice);
    store.addParticipant(userBob);

    store.splitBillByBasisPoints([
      { userId: userAlice.id, basisPoints: 7000 },
      { userId: userBob.id, basisPoints: 3000 },
    ]);
    store.splitPaymentEqually([userAlice.id, userBob.id]);

    const result = buildExpensePayload(useDraftStore.getState(), "2026-09-05");
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const { payload } = result.value;
    expect(payload.shares).toEqual([7000, 3000]);
    expect(payload.payers).toEqual([
      { participantIndex: 0, amountCents: 5000 },
      { participantIndex: 1, amountCents: 5000 },
    ]);
  });

  it("builds a single_amount expense split by fixed amounts", () => {
    const store = useDraftStore.getState();
    store.createExpense("Supermercado", "single_amount");
    store.updateExpense({ totalAmountInput: 5000 });
    store.addParticipant(userAlice);
    store.addParticipant(userBob);

    store.splitBillByFixed([
      { userId: userAlice.id, amountCents: 3500 },
      { userId: userBob.id, amountCents: 1500 },
    ]);
    store.setPayerFull(userBob.id);

    const result = buildExpensePayload(useDraftStore.getState(), "2026-09-05");
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const { payload } = result.value;
    expect(payload.shares).toEqual([3500, 1500]);
    expect(payload.payers).toEqual([{ participantIndex: 1, amountCents: 5000 }]);
  });

  it("keeps somebody whose items came entirely out of the discount", () => {
    const store = useDraftStore.getState();
    store.createExpense("Almoço", "itemized");
    store.updateExpense({ serviceFeeBasisPoints: 0, fixedFees: 1, discountCents: 2000 });
    [userAlice, userBob, userCarol].forEach(store.addParticipant);
    store.addItem({ description: "Prato feito", quantity: 1000, unitPriceCents: 1000, totalPriceCents: 1000 });
    store.addItem({ description: "Feijoada", quantity: 1000, unitPriceCents: 1000, totalPriceCents: 1000 });
    const [plate, feijoada] = useDraftStore.getState().items;
    store.assignItemsEqually([plate.id], [userAlice.id]);
    store.assignItemsEqually([feijoada.id], [userBob.id]);
    store.setPayerFull(userAlice.id);

    const result = buildExpensePayload(withoutBystanders(useDraftStore.getState()), "2026-09-05");

    expect(result).toMatchObject({
      ok: true,
      value: {
        header: { totalCents: 1, fixedFeeCents: 1, discountCents: 2000 },
        payload: {
          participants: [
            { kind: "user", userId: "user-alice" },
            { kind: "user", userId: "user-bob" },
          ],
          shares: [1, 0],
          payers: [{ participantIndex: 0, amountCents: 1 }],
          itemAssignments: [
            { itemIndex: 0, participantIndex: 0, amountCents: 1000 },
            { itemIndex: 1, participantIndex: 1, amountCents: 1000 },
          ],
        },
      },
    });
  });

  it("rejects payer total mismatch with payer_total_mismatch code", () => {
    const store = useDraftStore.getState();
    store.createExpense("Conta", "single_amount");
    store.updateExpense({ totalAmountInput: 5000 });
    store.addParticipant(userAlice);
    store.splitBillEqually([userAlice.id]);
    store.setPayerAmount(userAlice.id, 4000);

    const result = buildExpensePayload(useDraftStore.getState(), "2026-09-05");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issue).toEqual({ code: "payer_total_mismatch" });
  });

  it("rejects share total mismatch with share_total_mismatch code", () => {
    const store = useDraftStore.getState();
    store.createExpense("Conta", "single_amount");
    store.updateExpense({ totalAmountInput: 5000 });
    store.addParticipant(userAlice);
    store.addParticipant(userBob);
    store.splitBillByFixed([
      { userId: userAlice.id, amountCents: 2000 },
      { userId: userBob.id, amountCents: 2000 },
    ]);
    store.setPayerFull(userAlice.id);

    const result = buildExpensePayload(useDraftStore.getState(), "2026-09-05");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issue).toEqual({ code: "share_total_mismatch" });
  });
});
