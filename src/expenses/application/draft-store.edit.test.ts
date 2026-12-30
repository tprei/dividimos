import { describe, it, expect, beforeEach } from "vitest";
import { useDraftStore } from "@/expenses/application/draft-store";
import { buildExpensePayload } from "@/expenses/domain/draft-to-expense";
import {
  makeExpenseDetail,
  makeExpenseVersion,
  makeGuestParticipant,
  makeUserParticipant,
  userAlice,
} from "@/test/fixtures";

/**
 * Tests for the edit flow — verifying that wizard state can be restored
 * from a cached expense detail (hydrateFromDetail) and correctly modified.
 */
describe("Edit Expense Flow", () => {
  beforeEach(() => {
    useDraftStore.getState().reset();
    useDraftStore.setState({ currentUser: userAlice });
  });

  it("restores an itemized expense into the store", () => {
    const detail = makeExpenseDetail({
      current: makeExpenseVersion({
        merchantName: "Cantina",
        payload: {
          items: [{ description: "Pizza", quantityMilliunits: 1000, unitPriceCents: 5000, totalPriceCents: 5000 }],
          participants: [
            { kind: "user", userId: "user-alice" },
            { kind: "user", userId: "user-bob" },
          ],
          shares: [5500, 5500],
          payers: [{ participantIndex: 0, amountCents: 11000 }],
          itemAssignments: [
            { itemIndex: 0, participantIndex: 0, amountCents: 5000 },
            { itemIndex: 0, participantIndex: 1, amountCents: 5000 },
          ],
        },
      }),
      participants: [
        makeUserParticipant(0, 5500, 11000),
        makeUserParticipant(1, 5500, 0, {
          id: "user-bob",
          handle: "bob",
          name: "Bob Santos",
          avatarUrl: null,
          isBot: false,
        }),
      ],
    });

    useDraftStore.getState().hydrateFromDetail(detail, []);

    const state = useDraftStore.getState();
    expect(state.expense?.id).toBe("exp-detail-1");
    expect(state.expense?.title).toBe("Jantar");
    expect(state.expense?.merchantName).toBe("Cantina");
    expect(state.participants.map((p) => p.id)).toEqual(["user-alice", "user-bob"]);
    expect(state.items).toHaveLength(1);
    expect(state.items[0].quantity).toBe(1000);
    expect(state.payers).toHaveLength(1);
    expect(state.occurredOn).toBe("2026-08-30");
  });

  it("restores guests from an expense detail (regression: guests were previously always discarded)", () => {
    const detail = makeExpenseDetail({
      current: makeExpenseVersion({
        payload: {
          items: [{ description: "Pizza", quantityMilliunits: 1000, unitPriceCents: 10000, totalPriceCents: 10000 }],
          participants: [
            { kind: "user", userId: "user-alice" },
            { kind: "guest", guestId: "guest-maria", displayName: "Maria" },
          ],
          shares: [5500, 5500],
          payers: [{ participantIndex: 0, amountCents: 11000 }],
          itemAssignments: [
            { itemIndex: 0, participantIndex: 0, amountCents: 5000 },
            { itemIndex: 0, participantIndex: 1, amountCents: 5000 },
          ],
        },
      }),
      participants: [
        makeUserParticipant(0, 5500, 11000),
        makeGuestParticipant(1, 5500, {
          id: "guest-maria",
          displayName: "Maria",
          claimedBy: null,
          claimLinkGeneration: 0,
        }),
      ],
    });

    useDraftStore.getState().hydrateFromDetail(detail, []);

    const state = useDraftStore.getState();
    expect(state.guests).toEqual([{ id: "guest-maria", name: "Maria", remoteId: "guest-maria" }]);
    expect(state.getParticipantTotal("guest-maria")).toBe(5500);
  });

  it("restores a single_amount expense into billSplits and totalAmountInput", () => {
    const detail = makeExpenseDetail({
      expense: { id: "exp-single", occurredOn: "2026-09-02" },
      current: makeExpenseVersion({
        expenseId: "exp-single",
        occurredOn: "2026-09-02",
        title: "Aluguel",
        expenseType: "single_amount",
        totalCents: 200000,
        serviceFeeBasisPoints: 0,
        payload: {
          items: [],
          participants: [
            { kind: "user", userId: "user-alice" },
            { kind: "user", userId: "user-bob" },
          ],
          shares: [100000, 100000],
          payers: [{ participantIndex: 0, amountCents: 200000 }],
          itemAssignments: null,
        },
      }),
      participants: [
        makeUserParticipant(0, 100000, 200000),
        makeUserParticipant(1, 100000, 0, {
          id: "user-bob",
          handle: "bob",
          name: "Bob Santos",
          avatarUrl: null,
          isBot: false,
        }),
      ],
    });

    useDraftStore.getState().hydrateFromDetail(detail, []);

    const state = useDraftStore.getState();
    expect(state.expense?.expenseType).toBe("single_amount");
    expect(state.totalAmountInput).toBe(200000);
    expect(state.billSplits.map((b) => [b.userId, b.computedAmountCents])).toEqual([
      ["user-alice", 100000],
      ["user-bob", 100000],
    ]);
    expect(state.items).toHaveLength(0);
    expect(state.splits).toHaveLength(0);
    expect(state.occurredOn).toBe("2026-09-02");
  });

  describe("of a bill with a discount", () => {
    const dishes = [4500, 4500, 3999, 4999];
    const people = ["Alice", "Bob", "Carla", "Davi"].map((name, index) => ({
      id: `user-${index}`,
      handle: name.toLowerCase(),
      name,
      avatarUrl: null,
      isBot: false,
    }));
    const payload = {
      items: dishes.map((cents, index) => ({
        description: `Prato ${index}`,
        quantityMilliunits: 1000,
        unitPriceCents: cents,
        totalPriceCents: cents,
      })),
      participants: people.map(({ id }) => ({ kind: "user" as const, userId: id })),
      shares: [3925, 3925, 3493, 4354],
      payers: [{ participantIndex: 0, amountCents: 15697 }],
      itemAssignments: dishes.map((amountCents, index) => ({ itemIndex: index, participantIndex: index, amountCents })),
      splitMethod: null,
    };

    beforeEach(() =>
      useDraftStore.getState().hydrateFromDetail(
        makeExpenseDetail({
          expense: { creatorId: "user-0" },
          current: { totalCents: 15697, serviceFeeBasisPoints: 0, fixedFeeCents: 199, discountCents: 2500, payload },
          participants: people.map((person, index) =>
            makeUserParticipant(index, payload.shares[index], index === 0 ? 15697 : 0, person),
          ),
        }),
        [],
      ),
    );

    it("keeps every cent when only the title changes", () => {
      useDraftStore.getState().updateExpense({ title: "Almoço de sexta" });

      const built = buildExpensePayload(useDraftStore.getState(), "2026-09-05");

      expect(built).toMatchObject({
        ok: true,
        value: { header: { title: "Almoço de sexta", totalCents: 15697, fixedFeeCents: 199, discountCents: 2500 } },
      });
      expect(built.ok && built.value.payload).toEqual(payload);
    });

    it("divides the discount again when a dish leaves the bill", () => {
      const { items, removeItem, getGrandTotal, getParticipantTotal } = useDraftStore.getState();
      removeItem(items[3].id);

      expect(getGrandTotal()).toBe(10698);
      expect(people.map(({ id }) => getParticipantTotal(id))).toEqual([3701, 3701, 3296, 0]);
    });

    it("leaves the discount out of a bill with one total", () => {
      useDraftStore.getState().setExpenseType("single_amount");

      expect(useDraftStore.getState().expense?.discountCents).toBe(0);
      expect(useDraftStore.getState().getGrandTotal()).toBe(15697);
    });
  });

  it("allows updating expense metadata after restoring", () => {
    useDraftStore.getState().hydrateFromDetail(makeExpenseDetail(), []);

    useDraftStore.getState().updateExpense({
      title: "Titulo novo",
      merchantName: "Restaurante Novo",
      serviceFeeBasisPoints: 1200,
      fixedFees: 300,
    });

    const state = useDraftStore.getState();
    expect(state.expense?.title).toBe("Titulo novo");
    expect(state.expense?.merchantName).toBe("Restaurante Novo");
    expect(state.expense?.serviceFeeBasisPoints).toBe(1200);
    expect(state.expense?.fixedFees).toBe(300);
    // Verify id is preserved (not reset by createExpense)
    expect(state.expense?.id).toBe("exp-detail-1");
  });

  it("preserves existing participants when modifying expense metadata", () => {
    const detail = makeExpenseDetail({
      current: makeExpenseVersion({
        payload: {
          items: [],
          participants: [
            { kind: "user", userId: "user-alice" },
            { kind: "user", userId: "user-bob" },
          ],
          shares: [5500, 5500],
          payers: [{ participantIndex: 0, amountCents: 11000 }],
          itemAssignments: null,
        },
      }),
      participants: [
        makeUserParticipant(0, 5500, 11000),
        makeUserParticipant(1, 5500, 0, {
          id: "user-bob",
          handle: "bob",
          name: "Bob Santos",
          avatarUrl: null,
          isBot: false,
        }),
      ],
    });
    useDraftStore.getState().hydrateFromDetail(detail, []);

    useDraftStore.getState().updateExpense({ title: "Updated" });

    expect(useDraftStore.getState().participants.map((p) => p.id)).toEqual(["user-alice", "user-bob"]);
  });

  it("can add new items to a restored expense", () => {
    useDraftStore.getState().hydrateFromDetail(makeExpenseDetail(), []);

    useDraftStore.getState().addItem({
      description: "Bebida",
      quantity: 2000,
      unitPriceCents: 1500,
      totalPriceCents: 3000,
    });

    expect(useDraftStore.getState().items).toHaveLength(1);
    expect(useDraftStore.getState().items[0].description).toBe("Bebida");
  });

  it("gives two new guests of the same name their own ids, the same in every save", () => {
    const detail = makeExpenseDetail({
      current: makeExpenseVersion({
        expenseType: "single_amount",
        totalCents: 9000,
        serviceFeeBasisPoints: 0,
        payload: {
          items: [],
          participants: [{ kind: "user", userId: "user-alice" }],
          shares: [9000],
          payers: [{ participantIndex: 0, amountCents: 9000 }],
          itemAssignments: null,
        },
      }),
      participants: [makeUserParticipant(0, 9000, 9000)],
    });
    useDraftStore.getState().hydrateFromDetail(detail, []);
    const first = useDraftStore.getState().addGuest("Zé");
    const second = useDraftStore.getState().addGuest("Zé");
    useDraftStore.getState().splitBillEqually(["user-alice", first, second]);

    const savedGuestIds = () => {
      const built = buildExpensePayload(useDraftStore.getState(), "2026-09-05");
      if (!built.ok) throw new Error(built.issue.code);
      return built.value.payload.participants.flatMap((person) => (person.kind === "guest" ? [person.guestId] : []));
    };
    const before = savedGuestIds();
    useDraftStore.getState().updateExpense({ title: "Churrasco" });
    const after = savedGuestIds();

    expect(before).toEqual([expect.any(String), expect.any(String)]);
    expect(before[0]).not.toBe(before[1]);
    expect(after).toEqual(before);
  });

  it("gives a new guest from an edit left open by an older version one id for every save", async () => {
    const storageKey = useDraftStore.persist.getOptions().name ?? "";
    useDraftStore.getState().hydrateFromDetail(makeExpenseDetail(), []);
    useDraftStore.getState().addGuest("Zé");
    const { version, state } = JSON.parse(localStorage.getItem(storageKey) ?? "");
    const guests = state.guests.map(({ id, name }: { id: string; name: string }) => ({ id, name, remoteId: null }));
    useDraftStore.setState(useDraftStore.getInitialState(), true);
    localStorage.setItem(storageKey, JSON.stringify({ version, state: { ...state, guests } }));

    await useDraftStore.persist.rehydrate();
    const [{ mintedId }] = useDraftStore.getState().guests;
    useDraftStore.getState().updateExpense({ title: "Churrasco" });

    expect(mintedId).toMatch(/^[0-9a-f-]{36}$/);
    expect(useDraftStore.getState().guests).toEqual([expect.objectContaining({ name: "Zé", mintedId })]);
  });

  it("clears zombie state from a prior wizard session on hydrate", () => {
    useDraftStore.getState().hydrateFromDetail(makeExpenseDetail(), []);
    useDraftStore.getState().addGuest("Ghost");
    useDraftStore.getState().splitBillByFixed([{ userId: "user-alice", amountCents: 100 }]);
    expect(useDraftStore.getState().guests).toHaveLength(1);

    useDraftStore
      .getState()
      .hydrateFromDetail(
        makeExpenseDetail({ expense: { id: "exp-new" }, current: makeExpenseVersion({ expenseId: "exp-new" }) }),
        [],
      );

    const state = useDraftStore.getState();
    expect(state.expense?.id).toBe("exp-new");
    expect(state.guests).toHaveLength(0);
    expect(state.splits).toHaveLength(0);
    expect(state.billSplits).toEqual([
      { userId: "user-alice", splitType: "fixed", value: 11000, computedAmountCents: 11000 },
    ]);
    expect(state.payers).toEqual([]);
  });
});
