import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { QuickSplitForm } from "@/conversations/domain/quick-expense";
import { createExpense } from "@/expenses/application/save-expense";
import { clearAttemptIds } from "@/ledger/infrastructure/attempt-storage";
import type { Person } from "@/people/domain/person";
import { RequestError } from "@/shared/kernel/request-error";
import { me } from "@/test/store-fixtures";
import { useQuickExpenses } from "./use-quick-expenses";

const { playSound } = vi.hoisted(() => ({ playSound: vi.fn<(name: string) => void>() }));
vi.mock("@/shared/device/sounds", () => ({ playSound }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/expenses/application/save-expense", () => ({ createExpense: vi.fn() }));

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
    vi.mocked(createExpense).mockResolvedValue({ groupId: "group-saved", ledgerVersion: 2, eventId: null, expenseId: "pizza", versionNo: 1 });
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
