import { vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createExpense: vi.fn(),
  editExpense: vi.fn(),
  createExpenseWithGroup: vi.fn(),
  loadExpense: vi.fn(async (): Promise<void> => undefined),
  startDirectMessage: vi.fn(),
  inviteMember: vi.fn(),
}));

export { mocks };

vi.mock("@/expenses/application/load-expenses", () => ({ loadExpense: mocks.loadExpense }));
vi.mock("@/expenses/application/save-expense", () => ({
  createExpense: mocks.createExpense,
  editExpense: mocks.editExpense,
  expenseGroupId: vi.fn(async () => "g1"),
}));
vi.mock("@/expenses/application/create-expense-with-group", () => ({
  createExpenseWithGroup: mocks.createExpenseWithGroup,
}));
vi.mock("@/groups/application/start-direct-message", () => ({
  dmErrorMessage: (error: unknown) => String(error),
  startDirectMessage: mocks.startDirectMessage,
}));
vi.mock("@/groups/application/invite-member", () => ({ inviteMember: mocks.inviteMember }));
