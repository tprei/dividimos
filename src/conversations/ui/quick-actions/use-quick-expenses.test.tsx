import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { QuickSplitForm } from "@/conversations/domain/quick-expense";
import { createExpense, isExpenseRecorded } from "@/expenses/application/save-expense";
import type { TypedExpense } from "@/expenses/domain/parsed-expense";
import { clearAttemptIds, forgetLandedAttemptIds } from "@/ledger/infrastructure/attempt-storage";
import type { Person } from "@/people/domain/person";
import { RequestError } from "@/shared/kernel/request-error";
import { ledgerWithExpense } from "@/test/landed-ledger";
import { me } from "@/test/store-fixtures";
import { useQuickDraft, useQuickExpenses } from "./use-quick-expenses";

const { playSound, toast } = vi.hoisted(() => ({ playSound: vi.fn<(name: string) => void>(), toast: vi.fn() }));
vi.mock("@/shared/device/sounds", () => ({ playSound }));
vi.mock("react-hot-toast", () => ({ default: toast }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/expenses/application/save-expense", () => ({ createExpense: vi.fn(), isExpenseRecorded: vi.fn() }));

const taina: Person = { id: "user-taina", handle: "taina", name: "Tainá Brandão", avatarUrl: null, isBot: false };
const others = [taina];
const pizza: QuickSplitForm = {
  title: "Pizza",
  totalCents: 5000,
  payerId: me.id,
  mode: "equal",
  included: [me.id, taina.id],
  basisPointsById: {},
  centsById: { [me.id]: 2500, [taina.id]: 2500 },
};

function splitPizza(groupId: string) {
  const { result } = renderHook(() => useQuickExpenses({ me, groupId, others }));
  act(() => result.current.confirmSplit(pizza));
  return result;
}

describe("the sound of a bill split from the chat", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearAttemptIds();
  });

  it("plays once the bill is saved", async () => {
    vi.mocked(createExpense).mockResolvedValue({
      groupId: "group-saved",
      ledgerVersion: 2,
      eventId: null,
      expenseId: "pizza",
      versionNo: 1,
    });
    const quick = splitPizza("group-saved");
    expect(playSound).not.toHaveBeenCalled();

    await waitFor(() => expect(quick.current.split.status).toBe("confirmed"));
    expect(playSound.mock.calls).toEqual([["nota"]]);
  });

  it("stays silent when the server refuses the bill", async () => {
    vi.mocked(createExpense).mockRejectedValue(new RequestError("participant_not_member"));
    const quick = splitPizza("group-refused");

    await waitFor(() => expect(quick.current.split.status).toBe("error"));
    expect(playSound).not.toHaveBeenCalled();
  });
});

describe("a bill whose first request can still arrive after its retry was refused", () => {
  const ALREADY_SAVED = "Essa conta já estava salva. Confira os valores.";
  const sentIds = () => vi.mocked(createExpense).mock.calls.map(([{ clientId }]) => clientId);
  const answer = (groupId: string, eventId: number | null) => ({
    groupId,
    ledgerVersion: 2,
    eventId,
    expenseId: "first",
    versionNo: 1,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    clearAttemptIds();
    vi.mocked(createExpense)
      .mockReset()
      .mockRejectedValueOnce(new RequestError("network"))
      .mockRejectedValueOnce(new RequestError("participant_not_member"));
    vi.mocked(isExpenseRecorded).mockReset().mockResolvedValue(false);
  });

  it("asks to check the amounts when it was stored before the corrected one", async () => {
    const quick = splitPizza("group-late");
    await waitFor(() => expect(quick.current.split.status).toBe("unknown"));
    act(() => quick.current.confirmSplit(pizza));
    await waitFor(() => expect(quick.current.split.status).toBe("error"));

    vi.mocked(createExpense).mockResolvedValueOnce(answer("group-late", null));
    act(() =>
      quick.current.confirmSplit({ ...pizza, totalCents: 8000, centsById: { [me.id]: 4000, [taina.id]: 4000 } }),
    );
    await waitFor(() => expect(quick.current.split.status).toBe("confirmed"));

    expect(toast).toHaveBeenCalledExactlyOnceWith(ALREADY_SAVED);
    expect(new Set(sentIds()).size).toBe(1);
  });

  it("does not take the place of a message written after the ledger showed it", async () => {
    const groupId = "group-late-draft";
    const ride = (amountCents: number): TypedExpense => ({
      title: "Uber",
      amountCents,
      expenseType: "single_amount",
      splitType: "equal",
      allocations: [],
      items: [],
      participants: [],
      payerHandle: "SELF",
      merchantName: null,
      confidence: "high",
    });
    const { result } = renderHook(() => useQuickDraft({ me, groupId, counterparty: taina }));
    const confirm = (draft: TypedExpense) => act(() => result.current.confirmDraft(draft));
    act(() => result.current.startDraft());
    await confirm(ride(2790));
    await confirm(ride(2790));

    forgetLandedAttemptIds(me.id, groupId, ledgerWithExpense(groupId, sentIds()[0]).state);
    vi.mocked(createExpense).mockResolvedValueOnce(answer(groupId, null)).mockResolvedValueOnce(answer(groupId, 7));
    await expect(confirm(ride(2990))).resolves.toEqual({ expenseId: "first" });
    expect(toast).toHaveBeenCalledExactlyOnceWith(ALREADY_SAVED);
    act(() => result.current.startDraft());
    await confirm(ride(4100));

    const [first, retry, corrected, next] = sentIds();
    expect([retry, corrected]).toEqual([first, first]);
    expect(next).not.toBe(first);
    expect(toast).toHaveBeenCalledTimes(1);
  });
});
