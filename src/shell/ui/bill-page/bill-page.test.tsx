import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { useAppStore } from "@/store/app-store";
import { makeExpenseDetail } from "@/test/fixtures";
import { me, member, readyReads, snapshot } from "@/test/store-fixtures";
import { BillPage } from "./bill-page";

const mocks = vi.hoisted(() => ({ deleteExpense: vi.fn() }));

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "e1" }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock("@/expenses/application/load-expenses", () => ({ loadExpense: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/expenses/application/save-expense", () => ({ deleteExpense: mocks.deleteExpense }));
vi.mock("@/ledger/application/write-intent", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  newDeleteIntent: (input: { groupId: string; expenseId: string }) => ({ kind: "delete_expense", ...input }),
}));

beforeEach(() => {
  useAppStore.getState().reset();
});

it("deletes the open bill from its menu", async () => {
  mocks.deleteExpense.mockResolvedValueOnce(undefined);
  const detail = makeExpenseDetail({
    expense: { id: "e1", groupId: "g1", creatorId: me.id },
    current: { title: "Jantar" },
  });
  useAppStore.setState({
    hydrated: true,
    me,
    groups: { g1: snapshot("g1", { members: [member(me.id, "accepted")], payments: [] }) },
    groupOrder: ["g1"],
    ledgerRead: readyReads("g1"),
    expenseDetails: { e1: { ...detail, group: { id: "g1", name: "Viagem", kind: "group" } } },
  });
  const user = userEvent.setup();
  render(<BillPage />);

  await user.click(screen.getByRole("button", { name: "Mais opções" }));
  await user.click(screen.getByRole("button", { name: "Excluir conta" }));
  const dialog = await screen.findByRole("alertdialog", { name: "Excluir “Jantar”?" });
  await user.click(within(dialog).getByRole("button", { name: "Excluir conta" }));

  expect(mocks.deleteExpense).toHaveBeenCalledExactlyOnceWith({
    kind: "delete_expense",
    groupId: "g1",
    expenseId: "e1",
    corrections: null,
  });
  await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
});
