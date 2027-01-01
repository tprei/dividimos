import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import toast from "react-hot-toast";
import { useDraftStore } from "@/expenses/application/draft-store";
import { useKeyStore } from "@/keys/application/keys-store";
import { useAppStore } from "@/store/app-store";
import { userAlice, userBob, userCarlos } from "@/test/fixtures";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import { planGroup, useWizardSubmit, type SavedBill } from "./use-wizard-submit";
import type { Me } from "@/people/domain/person";
import { startNewSession } from "@/shared/backend/session";
import { makeUnlockedAccount } from "@/test/unlocked-account";
import { signedInUser } from "@/test/store-fixtures";

const { mockCreateExpense, mockCreateFirstGroupExpense, mockEditExpense } = vi.hoisted(() => ({
  mockCreateExpense: vi.fn(),
  mockCreateFirstGroupExpense: vi.fn(),
  mockEditExpense: vi.fn(),
}));

const { mockGetOrCreateDm, mockIsExpenseRecorded } = vi.hoisted(() => ({
  mockGetOrCreateDm: vi.fn(),
  mockIsExpenseRecorded: vi.fn(),
}));

vi.mock("@/expenses/application/save-expense", () => ({
  createExpense: mockCreateExpense,
  editExpense: mockEditExpense,
  expenseGroupId: vi.fn(async () => "group-1"),
  isExpenseRecorded: mockIsExpenseRecorded,
}));

vi.mock("@/groups/application/start-direct-message", () => ({
  startDirectMessage: mockGetOrCreateDm,
}));

vi.mock("@/expenses/application/create-expense-with-group", () => ({
  createExpenseWithGroup: mockCreateFirstGroupExpense,
}));

const { playSound } = vi.hoisted(() => ({ playSound: vi.fn<(name: string) => void>() }));
vi.mock("@/shared/device/sounds", () => ({ playSound }));

vi.mock("react-hot-toast");

const meAlice: Me = signedInUser({ id: userAlice.id, handle: "alice", name: "Alice Souza" });

function splitSingleExpense(expenseId?: string) {
  const store = useDraftStore.getState();
  store.setCurrentUser(userAlice);
  store.createExpense("Jantar", "single_amount");
  if (expenseId) store.updateExpense({ id: expenseId });
  store.updateExpense({ totalAmountInput: 10000 });
  store.addParticipant(userBob);
  store.splitBillEqually(["user-alice", "user-bob"]);
}

function setupValidSingleExpense(expenseId?: string) {
  splitSingleExpense(expenseId);
  const store = useDraftStore.getState();
  store.setPayerFull("user-alice");
  store.setOccurredOn("2026-09-06");
}

function saved(expenseId: string, answer: { ledgerVersion: number; eventId: number | null }) {
  return { groupId: "group-1", expenseId, ...answer };
}

type Plan = Parameters<ReturnType<typeof useWizardSubmit>["submit"]>[0];
const toGroup: Plan = async () => ({ kind: "existing", groupId: "group-1" });
const toViagemWithBob = async () => ({ kind: "create" as const, name: "Viagem", memberIds: ["user-bob"] });

describe("useWizardSubmit", () => {
  const router = { replace: vi.fn() };
  const onStaleVersion = vi.fn();
  const onSaved = vi.fn<(bill: SavedBill) => void>();

  type Edit = { expenseId: string; expectedVersionNo: number | null };

  function renderSubmit(edit?: Edit) {
    const { result } = renderHook(() =>
      useWizardSubmit({
        router,
        editExpenseId: edit?.expenseId ?? null,
        expectedVersionNo: edit?.expectedVersionNo ?? null,
        onStaleVersion,
        onSaved,
      }),
    );
    return result;
  }

  function openSubmit(edit?: Edit) {
    const result = renderSubmit(edit);
    return (plan: Plan = toGroup) => act(() => result.current.submit(plan));
  }

  beforeEach(async () => {
    useDraftStore.getState().reset();
    useAppStore.setState({ me: meAlice });
    useKeyStore.getState().setAccount(await makeUnlockedAccount(userAlice.id));
  });

  it("create path calls createExpense with payload from buildExpensePayload and resets store", async () => {
    setupValidSingleExpense();
    const draftKey = useDraftStore.getState().draftKey;
    mockCreateExpense.mockResolvedValueOnce(saved("exp-created-1", { ledgerVersion: 1, eventId: 42 }));

    const submit = openSubmit();
    const ok = await submit();

    expect(ok).toBe(true);
    expect(mockCreateExpense).toHaveBeenCalledOnce();
    const [call] = mockCreateExpense.mock.calls;
    expect(call[0].clientId).toBe(draftKey);
    expect(call[0].groupId).toBe("group-1");
    expect(call[0].header).toMatchObject({
      occurredOn: "2026-09-06",
      title: "Jantar",
      totalCents: 10000,
      expenseType: "single_amount",
    });
    expect(call[0].payload.shares).toEqual([5000, 5000]);
    expect(call[0].payload.participants).toEqual([
      { kind: "user", userId: "user-alice" },
      { kind: "user", userId: "user-bob" },
    ]);
    expect(router.replace).toHaveBeenCalledWith("/app/bill/exp-created-1");
    expect(useDraftStore.getState().expense).toBeNull();
    expect(onSaved).toHaveBeenCalledWith({
      expenseId: "exp-created-1",
      title: "Jantar",
      occurredOn: "2026-09-06",
      totalCents: 10000,
      guests: [],
    });
    expect(playSound.mock.calls).toEqual([["nota"]]);
  });

  it("stays on the saved bill when a guest still has to get a link, and leaves out who has no part", async () => {
    setupValidSingleExpense();
    const store = useDraftStore.getState();
    store.addGuest("Bia");
    store.addGuest("Mari", "11988887777");
    const [, mari] = useDraftStore.getState().guests;
    store.splitBillEqually(["user-alice", mari.id]);
    mockCreateExpense.mockResolvedValueOnce(saved("exp-guest", { ledgerVersion: 1, eventId: 42 }));

    const submit = openSubmit();
    await submit();

    expect(mockCreateExpense.mock.calls[0][0].payload.participants).toEqual([
      { kind: "user", userId: "user-alice" },
      { kind: "guest", guestId: expect.any(String), displayName: "Mari" },
    ]);
    expect(onSaved).toHaveBeenCalledWith(
      expect.objectContaining({
        expenseId: "exp-guest",
        guests: [{ participantIndex: 1, draftId: mari.id, name: "Mari", shareCents: 5000, phone: "11988887777" }],
      }),
    );
    expect(router.replace).not.toHaveBeenCalled();
    expect(useDraftStore.getState().expense).toBeNull();
  });

  it("edit path passes expectedVersionNo to editExpense and navigates to the bill", async () => {
    setupValidSingleExpense("exp-edit-1");
    mockEditExpense.mockResolvedValueOnce(saved("exp-edit-1", { ledgerVersion: 3, eventId: 43 }));

    const submit = openSubmit({ expenseId: "exp-edit-1", expectedVersionNo: 2 });
    const ok = await submit();

    expect(ok).toBe(true);
    expect(mockCreateExpense).not.toHaveBeenCalled();
    expect(mockEditExpense).toHaveBeenCalledOnce();
    const [call] = mockEditExpense.mock.calls;
    expect(call[0].targetId).toBe("exp-edit-1");
    expect(call[0].snapshot.expectedVersionNo).toBe(2);
    expect(call[0].snapshot.header.occurredOn).toBe("2026-09-06");
    expect(router.replace).toHaveBeenCalledWith("/app/bill/exp-edit-1");
  });

  it("uses the version kept in the draft when editing without one from the screen", async () => {
    const expenseId = "exp-edit-1";
    setupValidSingleExpense(expenseId);
    useDraftStore.getState().updateExpense({ recordedVersionNo: 5 });

    mockEditExpense.mockResolvedValueOnce(saved(expenseId, { ledgerVersion: 6, eventId: 44 }));

    const submit = openSubmit({ expenseId, expectedVersionNo: null });
    const ok = await submit();

    expect(ok).toBe(true);
    expect(mockEditExpense).toHaveBeenCalledOnce();
    const [call] = mockEditExpense.mock.calls;
    expect(call[0].snapshot.expectedVersionNo).toBe(5);
    expect(useDraftStore.getState().expense).toBeNull();
  });

  it("stale_version calls onStaleVersion and does not toast", async () => {
    setupValidSingleExpense("exp-edit-1");
    mockEditExpense.mockRejectedValueOnce(new RequestError("stale_version"));

    const submit = openSubmit({ expenseId: "exp-edit-1", expectedVersionNo: 2 });
    const ok = await submit();

    expect(ok).toBe(false);
    expect(onStaleVersion).toHaveBeenCalledOnce();
    expect(toast.custom).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(playSound).not.toHaveBeenCalled();
  });

  it("leaves it to whoever showed the refund to ask again when it changed", async () => {
    setupValidSingleExpense("exp-edit-1");
    mockEditExpense.mockRejectedValueOnce(new RequestError("refund_changed"));
    const result = renderSubmit({ expenseId: "exp-edit-1", expectedVersionNo: 2 });
    // Somebody else received part of what João gets back, so it goes on a record of money given back.
    const corrections = {
      changes: [{ paymentId: "p1", keptCents: 0 }],
      handedBack: [{ guestId: "joao", cents: 3000 }],
      shown: "João R$ 50,00",
      holdOn: () => true,
    };

    await act(async () => {
      await expect(result.current.submit(toGroup, corrections)).rejects.toMatchObject({ code: "refund_changed" });
    });

    expect(mockEditExpense.mock.calls[0][0].corrections).toBe(corrections);
    expect(result.current.submitting).toBe(false);
    expect(toast.error).not.toHaveBeenCalled();
    expect(onStaleVersion).not.toHaveBeenCalled();
    expect(useDraftStore.getState().expense).not.toBeNull();
  });

  it("says so itself when the ledger kept moving and no refund was shown", async () => {
    setupValidSingleExpense("exp-edit-1");
    mockEditExpense.mockRejectedValueOnce(new RequestError("refund_changed"));

    const submit = openSubmit({ expenseId: "exp-edit-1", expectedVersionNo: 2 });

    expect(await submit()).toBe(false);
    expect(toast.error).toHaveBeenCalledExactlyOnceWith("As contas mudaram agora. Confira de novo.");
    expect(onStaleVersion).not.toHaveBeenCalled();
    expect(useDraftStore.getState().expense).not.toBeNull();
  });

  it.each([
    ["keeps", "network", true],
    ["forgets", "not_expense_party", false],
  ] as const)("%s the edit it sent after %s", async (_name, code, kept) => {
    setupValidSingleExpense("exp-edit-1");
    let keptWhileSending: unknown;
    mockEditExpense.mockImplementationOnce(async (_intent: unknown, beforeSend: (hash: Uint8Array) => void) => {
      beforeSend(new Uint8Array([1, 2]));
      beforeSend(new Uint8Array([3, 4]));
      keptWhileSending = useDraftStore.getState().expense?.sentEdit;
      throw new RequestError(code);
    });

    const submit = openSubmit({ expenseId: "exp-edit-1", expectedVersionNo: 2 });
    await submit();

    const sent = { header: { title: "Jantar", totalCents: 10_000 }, payload: { shares: [5000, 5000] } };
    const both = [
      { versionHash: "\\x0102", ...sent },
      { versionHash: "\\x0304", ...sent },
    ];
    expect(keptWhileSending).toMatchObject(both);
    if (kept) expect(useDraftStore.getState().expense?.sentEdit).toMatchObject(both);
    else expect(useDraftStore.getState().expense?.sentEdit).toBeUndefined();
  });

  it("keeps the versions still unanswered when a later send is refused", async () => {
    setupValidSingleExpense("exp-edit-1");
    for (const [hash, code] of [
      [1, "network"],
      [2, "not_expense_party"],
    ] as const) {
      mockEditExpense.mockImplementationOnce(async (_intent: unknown, beforeSend: (hash: Uint8Array) => void) => {
        beforeSend(new Uint8Array([hash]));
        throw new RequestError(code);
      });
    }

    const submit = openSubmit({ expenseId: "exp-edit-1", expectedVersionNo: 2 });
    await submit();
    await submit();

    expect(useDraftStore.getState().expense?.sentEdit).toMatchObject([{ versionHash: "\\x01" }]);
    expect(useDraftStore.getState().expense?.sentEdit).toHaveLength(1);
  });

  it("edit path with no recorded base calls onStaleVersion and does not save", async () => {
    setupValidSingleExpense("exp-edit-1");

    const submit = openSubmit({ expenseId: "exp-edit-1", expectedVersionNo: null });
    const ok = await submit();

    expect(ok).toBe(false);
    expect(mockEditExpense).not.toHaveBeenCalled();
    expect(onStaleVersion).toHaveBeenCalledOnce();
  });

  it("edit path does not save a draft that holds another expense", async () => {
    setupValidSingleExpense("exp-other");

    const submit = openSubmit({ expenseId: "exp-edit-1", expectedVersionNo: 2 });
    const ok = await submit();

    expect(ok).toBe(false);
    expect(mockEditExpense).not.toHaveBeenCalled();
    expect(onStaleVersion).not.toHaveBeenCalled();
  });

  it("edit path keeps a draft that was replaced during a successful save", async () => {
    setupValidSingleExpense("exp-edit-1");
    mockEditExpense.mockImplementationOnce(async () => {
      useDraftStore.getState().rotateDraftKey();
      return saved("exp-edit-1", { ledgerVersion: 3, eventId: 43 });
    });

    const submit = openSubmit({ expenseId: "exp-edit-1", expectedVersionNo: 2 });
    const ok = await submit();

    expect(ok).toBe(false);
    expect(router.replace).not.toHaveBeenCalled();
    expect(useDraftStore.getState().expense?.id).toBe("exp-edit-1");
  });

  it("stale_version for a draft replaced during the save does not refresh the new draft", async () => {
    setupValidSingleExpense("exp-edit-1");
    mockEditExpense.mockImplementationOnce(async () => {
      useDraftStore.getState().rotateDraftKey();
      throw new RequestError("stale_version");
    });

    const submit = openSubmit({ expenseId: "exp-edit-1", expectedVersionNo: 2 });
    const ok = await submit();

    expect(ok).toBe(false);
    expect(onStaleVersion).not.toHaveBeenCalled();
  });

  it("edit path keeps a draft whose expense was replaced during a successful save", async () => {
    setupValidSingleExpense("exp-edit-1");
    mockEditExpense.mockImplementationOnce(async () => {
      useDraftStore.getState().updateExpense({ id: "exp-other" });
      return saved("exp-edit-1", { ledgerVersion: 3, eventId: 43 });
    });

    const submit = openSubmit({ expenseId: "exp-edit-1", expectedVersionNo: 2 });
    const ok = await submit();

    expect(ok).toBe(false);
    expect(router.replace).not.toHaveBeenCalled();
    expect(useDraftStore.getState().expense?.id).toBe("exp-other");
  });

  it("stale_version for a draft whose expense was replaced does not refresh the new draft", async () => {
    setupValidSingleExpense("exp-edit-1");
    mockEditExpense.mockImplementationOnce(async () => {
      useDraftStore.getState().updateExpense({ id: "exp-other" });
      throw new RequestError("stale_version");
    });

    const submit = openSubmit({ expenseId: "exp-edit-1", expectedVersionNo: 2 });
    const ok = await submit();

    expect(ok).toBe(false);
    expect(onStaleVersion).not.toHaveBeenCalled();
  });

  it("validation failure toasts and does not call the RPC", async () => {
    // Incomplete expense: no payer assigned, shares don't match payer total.
    // deliberately omit setPayerFull so payer total (0) !== total (10000)
    splitSingleExpense();

    const submit = openSubmit();
    const ok = await submit();

    expect(ok).toBe(false);
    expect(toast.error).toHaveBeenCalledWith("O pagamento não bate com o total da conta.");
    expect(mockCreateExpense).not.toHaveBeenCalled();
    expect(mockEditExpense).not.toHaveBeenCalled();
    expect(useDraftStore.getState().expense).not.toBeNull();
  });

  it("toasts when submitting a new expense with no group", async () => {
    setupValidSingleExpense();

    const submit = openSubmit();
    const ok = await submit(async () => ({ kind: "none" }));

    expect(ok).toBe(false);
    expect(toast.error).toHaveBeenCalledWith("Falta escolher o grupo da conta.");
    expect(mockCreateExpense).not.toHaveBeenCalled();
  });

  it("creates one expense when the submit button is spammed", async () => {
    setupValidSingleExpense();
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    mockCreateExpense.mockImplementation(async () => {
      await gate;
      return saved("exp-1", { ledgerVersion: 1, eventId: 1 });
    });

    const result = renderSubmit();

    const results: boolean[] = [];
    await act(async () => {
      const attempts = [
        result.current.submit(() => toGroup()),
        result.current.submit(() => toGroup()),
        result.current.submit(() => toGroup()),
      ];
      release?.();
      results.push(...(await Promise.all(attempts)));
    });

    expect(mockCreateExpense).toHaveBeenCalledOnce();
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it("sends the draft key as the client id so a retry cannot duplicate the bill", async () => {
    setupValidSingleExpense();
    const draftKey = useDraftStore.getState().draftKey;
    mockCreateExpense.mockRejectedValueOnce(new RequestError("network"));
    mockCreateExpense.mockResolvedValueOnce(saved("exp-1", { ledgerVersion: 1, eventId: 1 }));

    const submit = openSubmit();

    await submit();
    await submit();

    expect(draftKey).toBeTruthy();
    expect(mockCreateExpense.mock.calls[0][0].clientId).toBe(draftKey);
    expect(mockCreateExpense.mock.calls[1][0].clientId).toBe(draftKey);
  });

  it("opens the recorded bill, not what was typed here, when another tab already saved this draft", async () => {
    setupValidSingleExpense();
    useDraftStore.getState().addGuest("Bia");
    const [bia] = useDraftStore.getState().guests;
    useDraftStore.getState().splitBillEqually(["user-alice", bia.id]);
    mockCreateExpense.mockResolvedValueOnce(saved("exp-1", { ledgerVersion: 1, eventId: null }));

    const submit = openSubmit();
    await submit();

    expect(toast).toHaveBeenCalledWith("Essa conta já estava salva. Confira os valores.");
    expect(onSaved).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenCalledWith("/app/bill/exp-1");
    expect(useDraftStore.getState().expense).toBeNull();
  });

  it.each([
    ["the group", new RequestError("invalid_argument")],
    ["a person", new RequestError("recipient_has_no_keys")],
    [
      "the bill, once the group exists",
      new RequestError("group_created_expense_failed", { cause: new RequestError("invalid_argument") }),
    ],
  ])("opens the recorded bill when the server refuses %s of a draft saved by another tab", async (_what, refusal) => {
    setupValidSingleExpense();
    const { draftKey } = useDraftStore.getState();
    mockCreateFirstGroupExpense.mockRejectedValueOnce(refusal);
    mockIsExpenseRecorded.mockResolvedValueOnce(true);

    const submit = openSubmit();
    await submit(toViagemWithBob);

    expect(mockIsExpenseRecorded).toHaveBeenCalledWith(draftKey);
    expect(toast).toHaveBeenCalledWith("Essa conta já estava salva. Confira os valores.");
    expect(toast.error).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenCalledWith(`/app/bill/${draftKey}`);
    expect(useDraftStore.getState().expense).toBeNull();
  });

  it("keeps the same ids when it cannot tell whether a refused draft was already saved", async () => {
    setupValidSingleExpense();
    const { draftKey, createGroupId } = useDraftStore.getState();
    mockCreateExpense.mockRejectedValueOnce(new RequestError("invalid_argument"));
    mockIsExpenseRecorded.mockRejectedValueOnce(new RequestError("write_unconfirmed"));

    const submit = openSubmit();
    await submit();

    expect(toast.error).toHaveBeenCalledWith(
      "Não sabemos se a conta foi salva. Toque em Salvar de novo para confirmar.",
    );
    expect(router.replace).not.toHaveBeenCalled();
    expect(useDraftStore.getState()).toMatchObject({ draftKey, createGroupId, pendingCreate: { clientId: draftKey } });
  });

  it("keeps the draft under new ids when the server refuses it and holds no such bill", async () => {
    setupValidSingleExpense();
    const { draftKey } = useDraftStore.getState();
    const refusal = new RequestError("invalid_argument");
    mockCreateExpense.mockRejectedValueOnce(refusal);
    mockIsExpenseRecorded.mockResolvedValueOnce(false);

    const submit = openSubmit();
    await submit();

    expect(mockIsExpenseRecorded).toHaveBeenCalledWith(draftKey);
    expect(toast.error).toHaveBeenCalledWith(requestErrorMessage(refusal));
    expect(router.replace).not.toHaveBeenCalled();
    expect(useDraftStore.getState().draftKey).not.toBe(draftKey);
    expect(useDraftStore.getState().expense?.title).toBe("Jantar");
  });

  describe("when the retry of a bill sent without an answer is refused", () => {
    const refusal = new RequestError("invalid_argument");

    async function loseThenRefuse(retry: RequestError, first: RequestError = new RequestError("network")) {
      setupValidSingleExpense();
      mockCreateExpense.mockRejectedValueOnce(first).mockRejectedValueOnce(retry);
      mockIsExpenseRecorded.mockResolvedValueOnce(false);
      const save = openSubmit();
      await save();
      await save();
      return save;
    }

    it("keeps its id for what is saved next, so the first request cannot be stored next to it", async () => {
      const save = await loseThenRefuse(refusal);
      expect(toast.error).toHaveBeenLastCalledWith(requestErrorMessage(refusal));
      useDraftStore.getState().updateExpense({ title: "Almoço" });

      mockCreateExpense.mockResolvedValueOnce(saved("exp-1", { ledgerVersion: 2, eventId: null }));
      await save();

      const [[first], , [last]] = mockCreateExpense.mock.calls;
      expect(last.header.title).toBe("Almoço");
      expect(last.clientId).toBe(first.clientId);
      expect(toast).toHaveBeenCalledWith("Essa conta já estava salva. Confira os valores.");
      expect(router.replace).toHaveBeenCalledWith("/app/bill/exp-1");
    });

    it.each([
      ["the bill was deleted", new RequestError("expense_deleted")],
      [
        "the new group's bill was deleted",
        new RequestError("group_created_expense_failed", { cause: new RequestError("expense_deleted") }),
      ],
    ])("starts over with a new id once %s", async (_what, ending) => {
      const save = await loseThenRefuse(ending);
      mockCreateExpense.mockResolvedValueOnce(saved("exp-2", { ledgerVersion: 2, eventId: 2 }));
      await save();

      const [[first], , [last]] = mockCreateExpense.mock.calls;
      expect(last.clientId).not.toBe(first.clientId);
    });
  });

  it("opens the recorded bill when a retry finds it stored, since another tab may have stored it", async () => {
    setupValidSingleExpense();
    mockCreateExpense.mockRejectedValueOnce(new RequestError("network"));
    mockCreateExpense.mockResolvedValueOnce(saved("exp-1", { ledgerVersion: 1, eventId: null }));

    const submit = openSubmit();
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await submit();
    }

    expect(toast).toHaveBeenCalledWith("Essa conta já estava salva. Confira os valores.");
    expect(onSaved).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenCalledWith("/app/bill/exp-1");
  });

  it("writes a new group and its first bill through createExpenseWithGroup", async () => {
    setupValidSingleExpense();
    const { draftKey, createGroupId } = useDraftStore.getState();
    mockCreateFirstGroupExpense.mockResolvedValue({ expenseId: "exp-1", groupId: "g-new", eventId: 1 });

    const submit = openSubmit();
    const ok = await submit(toViagemWithBob);

    expect(ok).toBe(true);
    expect(mockCreateExpense).not.toHaveBeenCalled();
    expect(mockCreateFirstGroupExpense).toHaveBeenCalledOnce();
    expect(mockCreateFirstGroupExpense.mock.calls[0][0].draft).toEqual({
      groupId: createGroupId,
      clientId: draftKey,
      ownerId: userAlice.id,
      groupName: "Viagem",
      memberIds: ["user-bob"],
    });
    expect(router.replace).toHaveBeenCalledWith("/app/bill/exp-1");
  });

  it("keeps the draft frozen when the first-group write fails with an unknown outcome", async () => {
    setupValidSingleExpense();
    const draftKey = useDraftStore.getState().draftKey;
    mockCreateFirstGroupExpense.mockRejectedValue(new RequestError("unknown"));

    const submit = openSubmit();
    const ok = await submit(toViagemWithBob);

    expect(ok).toBe(false);
    expect(router.replace).not.toHaveBeenCalled();
    expect(useDraftStore.getState().pendingCreate?.clientId).toBe(draftKey);
    expect(useDraftStore.getState().draftKey).toBe(draftKey);
  });

  it("reuses the minted group id when a first-group write is retried", async () => {
    setupValidSingleExpense();
    mockCreateFirstGroupExpense
      .mockRejectedValueOnce(new RequestError("network"))
      .mockResolvedValueOnce({ expenseId: "exp-1", groupId: "g-new" });
    const planNewGroup = vi.fn(toViagemWithBob);

    const submit = openSubmit();

    const first = await submit(planNewGroup);
    const second = await submit(planNewGroup);

    expect(first).toBe(false);
    expect(second).toBe(true);
    // A frozen retry skips planning and resends the saved target.
    expect(planNewGroup).toHaveBeenCalledOnce();
    const [failedDraft, retriedDraft] = mockCreateFirstGroupExpense.mock.calls.map((call) => call[0].draft);
    expect(failedDraft.groupId).toEqual(expect.any(String));
    expect(retriedDraft).toEqual(failedDraft);
  });

  it("moves the draft onto the group a refused first bill created", async () => {
    setupValidSingleExpense();
    const draftKey = useDraftStore.getState().draftKey;
    const refusal = new RequestError("group_created_expense_failed", {
      cause: new RequestError("invalid_payload"),
    });
    mockCreateFirstGroupExpense.mockRejectedValueOnce(refusal);
    mockCreateExpense.mockResolvedValueOnce({ expenseId: "exp-2", groupId: "g-new" });

    const submit = openSubmit();
    let ok = await submit(toViagemWithBob);

    expect(ok).toBe(false);
    expect(toast.error).toHaveBeenCalledWith(requestErrorMessage(refusal));
    expect(router.replace).not.toHaveBeenCalled();
    expect(useDraftStore.getState().pendingCreate).toBeNull();
    expect(useDraftStore.getState().draftKey).not.toBe(draftKey);
    const groupId = mockCreateFirstGroupExpense.mock.calls[0][0].draft.groupId;
    expect(useDraftStore.getState().expense?.groupId).toBe(groupId);

    // The refused group now exists, so the retry plans onto it instead of creating another.
    ok = await submit(() =>
      planGroup({
        meId: userAlice.id,
        defaultGroupName: "",
      }),
    );

    expect(ok).toBe(true);
    expect(mockCreateFirstGroupExpense).toHaveBeenCalledOnce();
    expect(mockCreateExpense.mock.calls[0][0]).toMatchObject({ groupId });
    expect(router.replace).toHaveBeenCalledWith("/app/bill/exp-2");
  });

  it("keeps the create frozen and asks to confirm when the outcome is unknown", async () => {
    setupValidSingleExpense();
    const draftKey = useDraftStore.getState().draftKey;
    mockCreateExpense.mockRejectedValueOnce(new RequestError("network"));

    const submit = openSubmit();
    const ok = await submit();

    expect(ok).toBe(false);
    expect(toast.error).toHaveBeenCalledWith(
      "Não sabemos se a conta foi salva. Toque em Salvar de novo para confirmar.",
    );
    expect(router.replace).not.toHaveBeenCalled();
    expect(useDraftStore.getState().pendingCreate?.clientId).toBe(draftKey);
    expect(useDraftStore.getState().draftKey).toBe(draftKey);
  });

  it("retries a frozen create with the same content and client id without planning again", async () => {
    setupValidSingleExpense();
    mockCreateExpense.mockRejectedValueOnce(new RequestError("network"));
    mockCreateExpense.mockResolvedValueOnce(saved("exp-1", { ledgerVersion: 1, eventId: 1 }));
    const resolveGroup = vi.fn(async () => ({ kind: "existing" as const, groupId: "group-1" }));

    const submit = openSubmit();

    await submit(resolveGroup);
    useDraftStore.getState().updateExpense({ title: "Outro título" });
    expect(useDraftStore.getState().expense?.title).toBe("Jantar");

    const ok = await submit(resolveGroup);

    expect(ok).toBe(true);
    expect(resolveGroup).toHaveBeenCalledOnce();
    expect(mockCreateExpense).toHaveBeenCalledTimes(2);
    expect(mockCreateExpense.mock.calls[0][0].header.title).toBe("Jantar");
    expect(mockCreateExpense.mock.calls[1][0]).toEqual(mockCreateExpense.mock.calls[0][0]);
    expect(router.replace).toHaveBeenCalledWith("/app/bill/exp-1");
    expect(useDraftStore.getState().pendingCreate).toBeNull();
  });

  it("a definite refusal after saving clears the frozen create and rotates the draft key", async () => {
    setupValidSingleExpense();
    const draftKey = useDraftStore.getState().draftKey;
    const refusal = new RequestError("invalid_payload");
    mockCreateExpense.mockRejectedValueOnce(refusal);

    const submit = openSubmit();
    const ok = await submit();

    expect(ok).toBe(false);
    expect(toast.error).toHaveBeenCalledWith(requestErrorMessage(refusal));
    expect(router.replace).not.toHaveBeenCalled();
    expect(useDraftStore.getState().pendingCreate).toBeNull();
    expect(useDraftStore.getState().draftKey).not.toBe(draftKey);
    expect(useDraftStore.getState().expense?.title).toBe("Jantar");
  });

  it("a create refused before it is saved leaves nothing frozen", async () => {
    setupValidSingleExpense();

    const submit = openSubmit();
    const ok = await submit(async () => ({ kind: "invalid" }));

    expect(ok).toBe(false);
    expect(mockCreateExpense).not.toHaveBeenCalled();
    expect(useDraftStore.getState().pendingCreate).toBeNull();
  });

  it("ignores a completion that arrives after the account changed and keeps the frozen create", async () => {
    setupValidSingleExpense();
    mockCreateExpense.mockImplementationOnce(async () => {
      startNewSession();
      return saved("exp-1", { ledgerVersion: 1, eventId: 1 });
    });

    const submit = openSubmit();
    const ok = await submit();

    expect(ok).toBe(false);
    expect(router.replace).not.toHaveBeenCalled();
    expect(useDraftStore.getState().pendingCreate).not.toBeNull();
  });

  it("planGroup targets store expense.groupId without DM auto-targeting when 1 counterparty is present", async () => {
    setupValidSingleExpense();
    useDraftStore.getState().updateExpense({ groupId: "group-praia" });
    const plan = await planGroup({
      meId: userAlice.id,
      defaultGroupName: "",
    });
    expect(plan).toEqual({ kind: "existing", groupId: "group-praia" });
    expect(mockGetOrCreateDm).not.toHaveBeenCalled();
  });

  it("planGroup creates the named group when Novo grupo is picked with one other person", async () => {
    setupValidSingleExpense();
    useDraftStore.getState().setGroupSelection("create");
    useDraftStore.getState().setCreateGroupName("Viagem");
    const plan = await planGroup({ meId: userAlice.id, defaultGroupName: "Jantar" });
    expect(plan).toEqual({ kind: "create", name: "Viagem", memberIds: [userBob.id] });
    expect(mockGetOrCreateDm).not.toHaveBeenCalled();
  });

  it("planGroup uses the direct conversation when no group is picked and one other person is present", async () => {
    setupValidSingleExpense();
    mockGetOrCreateDm.mockResolvedValueOnce({ groupId: "dm-bob", created: true });
    const plan = await planGroup({ meId: userAlice.id, defaultGroupName: "Jantar" });
    expect(mockGetOrCreateDm).toHaveBeenCalledWith(userBob.id);
    expect(plan).toEqual({ kind: "existing", groupId: "dm-bob" });
    expect(useDraftStore.getState().expense?.groupId).toBe("dm-bob");
  });

  it("planGroup creates a group with the default name when a guest is present and no group is picked", async () => {
    setupValidSingleExpense();
    useDraftStore.getState().addGuest("Caio");
    const plan = await planGroup({ meId: userAlice.id, defaultGroupName: "Jantar" });
    expect(plan).toEqual({ kind: "create", name: "Jantar", memberIds: [userBob.id] });
    expect(mockGetOrCreateDm).not.toHaveBeenCalled();
  });

  it("planGroup creates the group when a guest makes an earlier direct conversation pick stale", async () => {
    setupValidSingleExpense();
    useDraftStore.getState().setGroupSelection("dm");
    useDraftStore.getState().addGuest("Caio");
    const plan = await planGroup({ meId: userAlice.id, defaultGroupName: "Jantar" });
    expect(plan).toEqual({ kind: "create", name: "Jantar", memberIds: [userBob.id] });
    expect(toast.error).not.toHaveBeenCalled();
    expect(mockGetOrCreateDm).not.toHaveBeenCalled();
  });

  it("planGroup creates the group when a second person makes an earlier direct conversation pick stale", async () => {
    setupValidSingleExpense();
    useDraftStore.getState().setGroupSelection("dm");
    useDraftStore.getState().addParticipant(userCarlos);
    const plan = await planGroup({ meId: userAlice.id, defaultGroupName: "Jantar" });
    expect(plan).toEqual({ kind: "create", name: "Jantar", memberIds: [userBob.id, userCarlos.id] });
    expect(toast.error).not.toHaveBeenCalled();
    expect(mockGetOrCreateDm).not.toHaveBeenCalled();
  });
});
