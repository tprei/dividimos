import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "@/store/app-store";
import { useDraftStore } from "@/expenses/application/draft-store";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { ExpenseReadHealth, ExpenseDetail, ExpenseVersion } from "@/ledger/domain/expense-record";
import type { Me } from "@/people/domain/person";
import { ensureDraftOwnedBy, selectDraftForType, useWizardInit } from "./use-wizard-init";
import type { WizardModes } from "@/expenses/domain/wizard-modes";
import { readDraftIntent } from "@/expenses/infrastructure/draft-intent-storage";
import { setDraftOwner } from "@/expenses/infrastructure/draft-storage";
import { loadExpense } from "@/expenses/application/load-expenses";

vi.mock("react-hot-toast", () => ({ default: { error: vi.fn() } }));
vi.mock("@/expenses/application/load-expenses", () => ({
  loadExpense: vi.fn(),
}));

const me: Me = {
  id: "user-me",
  handle: "alice",
  name: "Alice Souza",
  avatarUrl: null,
  isBot: false,
  email: "alice@example.com",
  onboarded: true,
  notificationPreferences: {},
};

const other = {
  id: "user-other",
  handle: "bob",
  name: "Bob Silva",
  avatarUrl: null,
  isBot: false,
};

function groupSnapshot(): GroupSnapshot {
  return {
    group: {
      id: "group-1",
      kind: "group",
      name: "Casa",
      creatorId: me.id,
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 1,
      createdAt: "2026-01-01T00:00:00Z",
    },
    dmState: "normal",
    dmCounterparty: null,
    members: [
      {
        groupId: "group-1",
        userId: me.id,
        status: "accepted",
        invitedBy: null,
        acceptedAt: null,
        user: me,
      },
      {
        groupId: "group-1",
        userId: other.id,
        status: "accepted",
        invitedBy: me.id,
        acceptedAt: "2026-01-01T00:00:00Z",
        user: other,
      },
    ],
    balances: [],
    guests: [],
    settlements: [],
    recentExpenses: [],
    lastEventId: 0,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: "2026-01-01T00:00:00Z",
    expenseCount: 0,
    pairwiseEdges: [],
    archivedAt: null,
    formerGuests: [],
    formerMembers: [],
    financialHistorySharedAt: null,
  };
}

function readHealth(lastRecordedVersionNo: number): ExpenseReadHealth {
  return {
    invalidLatest: false,
    unsupported: false,
    contentInconsistent: false,
    chainValid: true,
    lastRecordedVersionNo,
  };
}

function editExpenseDetail(editId: string, lastRecordedVersionNo = 3): ExpenseDetail {
  const currentVersion: ExpenseVersion = {
    expenseId: editId,
    versionNo: 3,
    authorId: me.id,
    createdAt: "2026-09-01T00:00:00Z",
    changeSummary: null,
    occurredOn: "2026-09-01",
    title: "Almoço de Trabalho",
    merchantName: null,
    expenseType: "single_amount",
    totalCents: 6000,
    serviceFeeBasisPoints: 0,
    fixedFeeCents: 0,
    payload: {
      items: [],
      itemAssignments: [],
      participants: [{ kind: "user", userId: me.id }],
      shares: [6000],
      payers: [{ participantIndex: 0, amountCents: 6000 }],
    },
  };
  return {
    expense: {
      id: editId,
      groupId: "group-1",
      creatorId: me.id,
      status: "active",
      currentVersionNo: 3,
      lastRecordedVersionNo,
      occurredOn: "2026-09-01",
      createdAt: "2026-09-01T00:00:00Z",
      deletedAt: null,
      deletedBy: null,
    },
    current: currentVersion,
    versions: [currentVersion],
    participants: [
      {
        participantIndex: 0,
        kind: "user",
        user: me,
        guest: null,
        shareCents: 6000,
        paidCents: 6000,
      },
    ],
    group: { id: "group-1", name: "Amigos", kind: "group" },
  };
}

function renderInit(overrides: Partial<Parameters<typeof useWizardInit>[0]> = {}) {
  return renderHook(() =>
    useWizardInit({
      modes: {
        dm: null,
        chatDraft: {
          groupId: "group-1",
          title: "Jantar",
          amountCents: 10000,
          expenseType: "single_amount",
          participantIds: [me.id, other.id],
          payerId: other.id,
        },
        editExpenseId: null,
        entryGroupId: "group-1",
        entryStep: null,
      },
      me,
      step: "participants",
      editAttempt: 0,
      onSetPendingGroupId: vi.fn(),
      onSetBillType: vi.fn(),
      onSetStep: vi.fn(),
      onSetIsEditing: vi.fn(),
      onSetIsDmMode: vi.fn(),
      onSetEditBase: vi.fn(),
      ...overrides,
    }),
  );
}

describe("useWizardInit chat actors", () => {
  beforeEach(() => {
    localStorage.clear();
    useDraftStore.getState().reset();
    useAppStore.setState({
      me,
      groups: { "group-1": groupSnapshot() },
      groupOrder: ["group-1"],
    });
  });

  it("hydrates only current group actors and opens the draft", () => {
    const onSetStep = vi.fn();
    renderInit({ onSetStep });

    const state = useDraftStore.getState();
    expect(state.participants.map((participant) => participant.id)).toEqual([me.id, other.id]);
    expect(state.billSplits.map((split) => split.userId)).toEqual([me.id, other.id]);
    expect(state.payers).toMatchObject([{ userId: other.id, amountCents: 10000 }]);
    expect(onSetStep).toHaveBeenCalledWith("info");
  });

  it("fails closed before creating a draft when an actor is stale", () => {
    renderInit({
      modes: {
        dm: null,
        chatDraft: {
          groupId: "group-1",
          title: "Jantar",
          amountCents: 10000,
          expenseType: "single_amount",
          participantIds: [me.id, "stale-user"],
          payerId: me.id,
        },
        editExpenseId: null,
        entryGroupId: "group-1",
        entryStep: null,
      },
    });

    expect(useDraftStore.getState().expense).toBeNull();
  });

  it("seeds the group's accepted members when the URL names no actors", () => {
    renderInit({
      modes: {
        dm: null,
        chatDraft: {
          groupId: "group-1",
          title: "Uber",
          amountCents: 2500,
          expenseType: "single_amount",
        },
        editExpenseId: null,
        entryGroupId: "group-1",
        entryStep: null,
      },
    });

    // Without an actor set there is nothing to reject, so the draft opens with
    // the group as any other new bill would.
    const participantIds = useDraftStore.getState().participants.map((p) => p.id);
    expect(participantIds).toContain(other.id);
    expect(useDraftStore.getState().expense).not.toBeNull();
  });

  it("pins the last recorded version when hydrating an existing expense for editing", async () => {
    const editId = "exp-edit-1";
    // The newest recorded version (4) is invalid, so the shown version stays 3.
    vi.mocked(loadExpense).mockImplementationOnce(async () => {
      useAppStore.setState({
        expenseDetails: { [editId]: editExpenseDetail(editId, 4) },
        expenseHealth: { [editId]: { ...readHealth(4), invalidLatest: true } },
      });
    });
    const onSetEditBase = vi.fn();

    renderInit({
      onSetEditBase,
      modes: {
        dm: null,
        chatDraft: null,
        editExpenseId: editId,
        entryGroupId: "group-1",
        entryStep: null,
      },
    });
    await act(async () => {});

    expect(readDraftIntent()).toMatchObject({
      kind: "edit",
      expenseId: editId,
      expectedVersionNo: 4,
    });
    expect(onSetEditBase).toHaveBeenCalledWith({ expenseId: editId, versionNo: 4 });
  });

  it("refreshes instead of hydrating a cached detail behind the recorded version", async () => {
    const editId = "exp-edit-4";
    useAppStore.setState({
      expenseDetails: { [editId]: editExpenseDetail(editId) },
      expenseHealth: { [editId]: readHealth(5) },
    });
    vi.mocked(loadExpense).mockImplementationOnce(async () => {
      useAppStore.setState({
        expenseDetails: { [editId]: editExpenseDetail(editId) },
        expenseHealth: { [editId]: readHealth(3) },
      });
    });

    renderInit({
      modes: {
        dm: null,
        chatDraft: null,
        editExpenseId: editId,
        entryGroupId: "group-1",
        entryStep: null,
      },
    });
    await act(async () => {});

    expect(loadExpense).toHaveBeenCalledWith(editId);
    expect(readDraftIntent()).toMatchObject({
      kind: "edit",
      expenseId: editId,
      expectedVersionNo: 3,
    });
  });

  it("pins the last recorded version once a refresh has loaded the expense", async () => {
    const editId = "exp-edit-2";
    vi.mocked(loadExpense).mockImplementationOnce(async () => {
      useAppStore.setState({
        expenseDetails: { [editId]: editExpenseDetail(editId, 5) },
        expenseHealth: { [editId]: readHealth(5) },
      });
    });
    const onSetEditBase = vi.fn();

    renderInit({
      onSetEditBase,
      modes: {
        dm: null,
        chatDraft: null,
        editExpenseId: editId,
        entryGroupId: "group-1",
        entryStep: null,
      },
    });
    await act(async () => {});

    expect(loadExpense).toHaveBeenCalledWith(editId);
    expect(readDraftIntent()).toMatchObject({
      kind: "edit",
      expenseId: editId,
      expectedVersionNo: 5,
    });
    expect(onSetEditBase).toHaveBeenCalledWith({ expenseId: editId, versionNo: 5 });
  });

  it("re-arms edit hydration when the edit scope changes and returns", async () => {
    const firstId = "exp-scope-1";
    const secondId = "exp-scope-2";
    vi.mocked(loadExpense).mockImplementation(async (id: string) => {
      useAppStore.setState((s) => ({
        expenseDetails: { ...s.expenseDetails, [id]: editExpenseDetail(id) },
        expenseHealth: { ...s.expenseHealth, [id]: readHealth(3) },
      }));
    });
    const onSetEditBase = vi.fn();
    let modes: WizardModes = {
      dm: null,
      chatDraft: null,
      editExpenseId: firstId,
      entryGroupId: null,
      entryStep: null,
    };
    const { rerender } = renderHook(() =>
      useWizardInit({
        modes,
        me,
        step: "info",
        editAttempt: 0,
        onSetPendingGroupId: vi.fn(),
        onSetBillType: vi.fn(),
        onSetStep: vi.fn(),
        onSetIsEditing: vi.fn(),
        onSetIsDmMode: vi.fn(),
        onSetEditBase,
      }),
    );
    await act(async () => {});
    expect(onSetEditBase).toHaveBeenCalledWith({ expenseId: firstId, versionNo: 3 });

    modes = { ...modes, editExpenseId: secondId };
    rerender();
    await act(async () => {});
    expect(loadExpense).toHaveBeenCalledWith(secondId);
    expect(onSetEditBase).toHaveBeenLastCalledWith({ expenseId: secondId, versionNo: 3 });

    modes = { ...modes, editExpenseId: null };
    rerender();
    modes = { ...modes, editExpenseId: firstId };
    rerender();
    await act(async () => {});
    expect(onSetEditBase).toHaveBeenLastCalledWith({ expenseId: firstId, versionNo: 3 });
  });

  it("keeps the second edit intact when the first expense loads after navigation", async () => {
    const firstId = "exp-pending";
    const secondId = "exp-cached";
    const { promise, resolve } = Promise.withResolvers<void>();
    vi.mocked(loadExpense).mockImplementationOnce(async () => {
      await promise;
      useAppStore.setState((s) => ({
        expenseDetails: { ...s.expenseDetails, [firstId]: editExpenseDetail(firstId) },
        expenseHealth: { ...s.expenseHealth, [firstId]: readHealth(3) },
      }));
    });
    useAppStore.setState({
      expenseDetails: { [secondId]: editExpenseDetail(secondId) },
      expenseHealth: { [secondId]: readHealth(3) },
    });
    const modes: WizardModes = {
      dm: null, chatDraft: null, editExpenseId: firstId, entryGroupId: null, entryStep: null,
    };
    const { rerender } = renderHook(
      (editExpenseId: string) => useWizardInit({
        modes: { ...modes, editExpenseId }, me, step: "info", editAttempt: 0,
        onSetPendingGroupId: vi.fn(), onSetBillType: vi.fn(), onSetStep: vi.fn(),
        onSetIsEditing: vi.fn(), onSetIsDmMode: vi.fn(), onSetEditBase: vi.fn(),
      }),
      { initialProps: firstId },
    );

    rerender(secondId);
    await act(async () => { resolve(); });
    expect(readDraftIntent()).toMatchObject({ kind: "edit", expenseId: secondId, expectedVersionNo: 3 });
  });

  it("writes no edit intent while the expense has no recorded health", async () => {
    const editId = "exp-edit-3";
    vi.mocked(loadExpense).mockResolvedValueOnce(undefined);
    useAppStore.setState({
      expenseDetails: { [editId]: editExpenseDetail(editId) },
      expenseHealth: {},
    });

    renderInit({
      modes: {
        dm: null,
        chatDraft: null,
        editExpenseId: editId,
        entryGroupId: "group-1",
        entryStep: null,
      },
    });
    await act(async () => {});

    expect(loadExpense).toHaveBeenCalledWith(editId);
    expect(readDraftIntent()).toBeNull();
  });
});


describe("draft ownership", () => {
  it("resets the live draft when another account owns the persisted one", () => {
    const store = useDraftStore.getState();
    store.setCurrentUser({
      id: "user-a",
      handle: "alice",
      name: "Alice",
      avatarUrl: null,
      isBot: false,
    });
    store.createExpense("Churrasco", "itemized");
    setDraftOwner("user-a");

    ensureDraftOwnedBy("user-b");
    expect(useDraftStore.getState().expense).toBeNull();
  });
});

describe("selectDraftForType", () => {
  beforeEach(() => {
    useDraftStore.getState().reset();
    useDraftStore.getState().setCurrentUser({
      id: "user-alice",
      handle: "alice",
      name: "Alice",
      avatarUrl: null,
      isBot: false,
    });
  });

  it("keeps the work already in the draft when the same type is picked again", () => {
    const store = useDraftStore.getState();
    selectDraftForType(store, "itemized", null);

    const started = useDraftStore.getState();
    started.addItem({
      description: "Picanha",
      quantity: 1,
      unitPriceCents: 9000,
      totalPriceCents: 9000,
    });
    started.addGuest("Bia");
    const draftId = useDraftStore.getState().expense?.id;
    const draftKey = useDraftStore.getState().draftKey;

    // Back to the type step, then forward again on the same type.
    selectDraftForType(useDraftStore.getState(), "itemized", null);

    const after = useDraftStore.getState();
    expect(after.expense?.id).toBe(draftId);
    expect(after.draftKey).toBe(draftKey);
    expect(after.items).toHaveLength(1);
    expect(after.guests).toHaveLength(1);
  });

  it("starts a fresh draft when the user switches to the other type", () => {
    selectDraftForType(useDraftStore.getState(), "itemized", null);
    useDraftStore.getState().addItem({
      description: "Picanha",
      quantity: 1,
      unitPriceCents: 9000,
      totalPriceCents: 9000,
    });

    selectDraftForType(useDraftStore.getState(), "single_amount", null);

    const after = useDraftStore.getState();
    expect(after.expense?.expenseType).toBe("single_amount");
    expect(after.items).toHaveLength(0);
  });

  it("seeds a group chosen before the draft started", () => {
    selectDraftForType(useDraftStore.getState(), "itemized", "group-1");
    expect(useDraftStore.getState().expense?.groupId).toBe("group-1");
  });

  it("preserves expense.groupId across step transitions when returning to type step and re-selecting itemized", () => {
    const store = useDraftStore.getState();
    store.createExpense("Churrasco", "itemized", undefined, "group-praia");
    selectDraftForType(useDraftStore.getState(), "itemized", null);
    expect(useDraftStore.getState().expense?.groupId).toBe("group-praia");
  });
});
