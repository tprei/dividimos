import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { useKeyStore } from "@/keys/application/keys-store";
import { currentSession } from "@/shared/backend/session";
import { useAppStore } from "@/store/app-store";
import { makeExpenseDetail } from "@/test/fixtures";
import { me, member, readyReads, snapshot } from "@/test/store-fixtures";
import { makeUnlockedAccount } from "@/test/unlocked-account";
import { BillPage } from "./bill-page";

const mocks = vi.hoisted(() => ({ deleteExpense: vi.fn() }));

vi.mock("next/navigation", async () => ({
  ...(await import("@/test/next-navigation")),
  useParams: () => ({ id: "e1" }),
}));
vi.mock("@/expenses/application/load-expenses", () => ({ loadExpense: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/expenses/application/save-expense", () => ({ deleteExpense: mocks.deleteExpense }));

beforeEach(async () => {
  useAppStore.getState().reset();
  useKeyStore.getState().setAccount(await makeUnlockedAccount(me.id));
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
    intentId: expect.any(String),
    accountId: me.id,
    session: currentSession(),
    groupId: "g1",
    targetId: "e1",
    corrections: expect.objectContaining({ changes: [], handedBack: [] }),
  });
  await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
});
