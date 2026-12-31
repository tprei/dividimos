import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useDraftStore } from "@/expenses/application/draft-store";
import { useAppStore } from "@/store/app-store";
import { me, namedMember, readyReads, snapshot } from "@/test/store-fixtures";
import NewBillPage from "./page";
import "@/expenses/ui/wizard/type-step";

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  search: new URLSearchParams(),
  createExpense: vi.fn(),
  createExpenseWithGroup: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, replace: mocks.replace }),
  useSearchParams: () => mocks.search,
}));
vi.mock("@/expenses/application/load-expenses", () => ({ loadExpense: vi.fn(async () => undefined) }));
vi.mock("@/expenses/application/save-expense", () => ({
  createExpense: mocks.createExpense,
  editExpense: vi.fn(),
  expenseGroupId: vi.fn(async () => "g1"),
}));
vi.mock("@/expenses/application/create-expense-with-group", () => ({
  createExpenseWithGroup: mocks.createExpenseWithGroup,
}));
vi.mock("@/groups/application/start-direct-message", () => ({
  dmErrorMessage: (error: unknown) => String(error),
  startDirectMessage: vi.fn(),
}));
vi.mock("@/groups/application/invite-member", () => ({ inviteMember: vi.fn() }));
vi.mock("react-hot-toast", () => ({ default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

const alice = namedMember(me.id, "accepted", me.name);
const bob = namedMember("user-2", "accepted", "Bob Reis");
const carla = namedMember("user-3", "accepted", "Carla Dias");

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const nameField = () => screen.findByRole("textbox", { name: "Nome da conta" });
const amountField = () => screen.getByRole("textbox", { name: "Valor total" });

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mocks.search = new URLSearchParams();
  mocks.createExpense.mockResolvedValue({ groupId: "g1", ledgerVersion: 1, eventId: 1, expenseId: "exp-1" });
  mocks.createExpenseWithGroup.mockResolvedValue({ groupId: "g2", ledgerVersion: 1, eventId: 1, expenseId: "exp-2" });
  useDraftStore.getState().reset();
  useAppStore.getState().reset();
  useAppStore.setState({
    me,
    groups: {
      g1: snapshot("g1", {
        group: { ...snapshot("g1").group, name: "Viagem" },
        members: [alice, bob, carla],
      }),
    },
    groupOrder: ["g1"],
    ledgerRead: readyReads("g1"),
    bootstrapStatus: "ready",
  });
});

async function answerWhat(user: ReturnType<typeof userEvent.setup>, title: string, amount: string) {
  await user.type(await nameField(), title);
  await user.type(amountField(), amount);
}

describe("a new bill", () => {
  it("is saved with a group in three taps after the name and the amount", async () => {
    const user = userEvent.setup();
    render(<NewBillPage />);
    await answerWhat(user, "Churrasco", "186");

    await user.click(button("OK"));
    expect(screen.getByRole("heading", { name: "Com quem?" })).toBeInTheDocument();
    await user.click(button("Viagem"));
    expect(button(/^Pagou Você/)).toBeInTheDocument();
    await user.click(button("Salvar conta"));

    await waitFor(() => expect(mocks.createExpense).toHaveBeenCalledTimes(1));
    expect(mocks.createExpense.mock.calls[0][0]).toMatchObject({
      groupId: "g1",
      header: { title: "Churrasco", totalCents: 18600, expenseType: "single_amount" },
      payload: {
        participants: [
          { kind: "user", userId: "user-1" },
          { kind: "user", userId: "user-2" },
          { kind: "user", userId: "user-3" },
        ],
        shares: [6200, 6200, 6200],
        payers: [{ participantIndex: 0, amountCents: 18600 }],
        splitMethod: "equal",
      },
    });
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/app/bill/exp-1"));
  });

  it("shows the bill loading, and never what was typed here as saved, when it was already recorded", async () => {
    mocks.createExpense.mockResolvedValue({ groupId: "g1", ledgerVersion: 1, eventId: null, expenseId: "exp-1" });
    const user = userEvent.setup();
    render(<NewBillPage />);
    await answerWhat(user, "Churrasco", "186");
    await user.click(button("OK"));
    await user.click(button("Viagem"));
    await user.click(button("Salvar conta"));

    expect(await screen.findByRole("status", { name: "Carregando conta" })).toBeInTheDocument();
    expect(screen.queryByText("Conta salva")).not.toBeInTheDocument();
    expect(mocks.replace).toHaveBeenCalledWith("/app/bill/exp-1");
  });

  it("goes back to the first question when the draft is discarded while it is being saved", async () => {
    mocks.createExpense.mockReturnValue(new Promise(() => undefined));
    const user = userEvent.setup();
    render(<NewBillPage />);
    await answerWhat(user, "Churrasco", "186");
    await user.click(button("OK"));
    await user.click(button("Viagem"));
    await user.click(button("Salvar conta"));
    await user.click(await screen.findByRole("button", { name: "Descartar" }));
    await user.click(button("Descartar mesmo assim"));

    expect(await nameField()).toHaveValue("");
    expect(screen.queryByRole("status", { name: "Carregando conta" })).not.toBeInTheDocument();
  });

  it("moves to the amount on Enter, and finishes on Enter once both are answered", async () => {
    const user = userEvent.setup();
    render(<NewBillPage />);
    await user.type(await nameField(), "Churrasco{Enter}");
    expect(amountField()).toHaveFocus();
    await user.type(amountField(), "186{Enter}");
    expect(screen.getByRole("heading", { name: "Com quem?" })).toBeInTheDocument();
  });

  it("steps back one question at a time and keeps what was answered", async () => {
    const user = userEvent.setup();
    render(<NewBillPage />);
    await answerWhat(user, "Churrasco", "186");
    expect(screen.queryByRole("button", { name: "Voltar" })).not.toBeInTheDocument();
    await user.click(button("OK"));
    await user.click(button("Viagem"));
    expect(button("Salvar conta")).toBeEnabled();

    await user.click(button("Voltar"));
    expect(screen.getByRole("heading", { name: "Com quem?" })).toBeInTheDocument();
    await user.click(button("Voltar"));
    expect(await nameField()).toHaveValue("Churrasco");
    expect(screen.queryByRole("button", { name: "Voltar" })).not.toBeInTheDocument();
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it("offers a single way back out of the voice entry reopened from a finished bill", async () => {
    const draft = useDraftStore.getState();
    draft.setCurrentUser(me);
    draft.createExpense("Churrasco", "single_amount", undefined, "g1");
    draft.updateExpense({ totalAmountInput: 18600 });
    draft.replacePeople("g1", { participants: [me, bob.user, carla.user] });
    mocks.search = new URLSearchParams("resume=1");
    const user = userEvent.setup();
    render(<NewBillPage />);
    await user.click(await screen.findByRole("button", { name: /^Com Viagem/ }));
    await user.click(button(/^Mudar Churrasco/));
    await user.click(button("Falar"));

    expect(screen.getAllByRole("button", { name: "Voltar" })).toHaveLength(1);
  });

  it("skips the question of who when it starts from a group", async () => {
    mocks.search = new URLSearchParams("groupId=g1");
    const user = userEvent.setup();
    render(<NewBillPage />);
    await answerWhat(user, "Mercado", "30");
    await user.click(button("OK"));
    expect(screen.queryByRole("heading", { name: "Com quem?" })).not.toBeInTheDocument();
    expect(button("Salvar conta")).toBeEnabled();
    expect(button(/^Com Viagem/)).toBeInTheDocument();
  });

  it("changes the total later without losing who it is with", async () => {
    const user = userEvent.setup();
    render(<NewBillPage />);
    await answerWhat(user, "Uber", "30");
    await user.click(button("OK"));
    await user.click(button("Viagem"));
    await user.click(button(/^Mudar Uber/));
    await user.clear(amountField());
    await user.type(amountField(), "60");
    await user.click(button("OK"));
    await user.click(button("Salvar conta"));
    await waitFor(() => expect(mocks.createExpense).toHaveBeenCalledTimes(1));
    expect(mocks.createExpense.mock.calls[0][0].payload.shares).toEqual([2000, 2000, 2000]);
  });

  it("keeps what was typed for one person when the next amount is typed without its comma and fixed", async () => {
    const davi = namedMember("user-4", "accepted", "Davi Prado");
    const elis = namedMember("user-5", "accepted", "Elis Moura");
    useAppStore.setState({ groups: { g1: snapshot("g1", { members: [alice, bob, carla, davi, elis] }) } });
    mocks.search = new URLSearchParams("groupId=g1");
    const user = userEvent.setup();
    render(<NewBillPage />);
    await answerWhat(user, "Mercado da praia", "287,35");
    await user.click(button("OK"));
    await user.click(button(/^Divide/));
    await user.click(screen.getByRole("radio", { name: "Valores" }));
    const amountOf = (name: string) => screen.getByRole("textbox", { name: `Valor que ${name} consumiu` });

    await user.clear(amountOf("Alice"));
    await user.type(amountOf("Alice"), "41,90");
    await user.clear(amountOf("Bob Reis"));
    await user.type(amountOf("Bob Reis"), "6250");
    await user.clear(amountOf("Bob Reis"));
    await user.type(amountOf("Bob Reis"), "62,50");
    await user.click(button("Salvar conta"));

    await waitFor(() => expect(mocks.createExpense).toHaveBeenCalledTimes(1));
    expect(mocks.createExpense.mock.calls[0][0].payload).toMatchObject({
      participants: [
        { kind: "user", userId: "user-1" },
        { kind: "user", userId: "user-2" },
        { kind: "user", userId: "user-3" },
        { kind: "user", userId: "user-4" },
        { kind: "user", userId: "user-5" },
      ],
      shares: [4190, 6250, 6099, 6098, 6098],
      splitMethod: "fixed",
    });
  });

  it("waits until every item belongs to somebody", async () => {
    const user = userEvent.setup();
    render(<NewBillPage />);
    await user.type(await nameField(), "Boteco");
    await user.click(button("Por item"));
    await user.type(screen.getByRole("textbox", { name: "Nome do item novo" }), "Pizza");
    await user.type(screen.getByRole("textbox", { name: "Preço unitário" }), "30");
    await user.click(button("Adicionar"));
    await user.click(button("Continuar"));
    await user.click(button("Viagem"));

    expect(button("Salvar conta")).toBeDisabled();
    expect(screen.getByText("Falta dizer de quem é 1 item.")).toBeInTheDocument();
    await user.click(button("Tudo igual pra todos"));
    expect(button("Salvar conta")).toBeEnabled();
  });

  it("stays on the saved bill to hand a guest their link", async () => {
    const user = userEvent.setup();
    render(<NewBillPage />);
    await answerWhat(user, "Churrasco", "90");
    await user.click(button("OK"));
    await user.click(within(screen.getByRole("list", { name: "Pessoas" })).getByRole("button", { name: "Bob" }));
    await user.click(button("Outra pessoa"));
    await user.type(screen.getByRole("textbox", { name: "Adicionar pessoas" }), "Mari");
    await user.click(button("Adicionar Mari como convidado"));
    await user.click(button("Continuar com Bob e Mari"));
    await user.click(button("Salvar conta"));

    expect(await screen.findByRole("list", { name: "Convidados" })).toHaveTextContent(/Mari.*parte de R\$\s30,00/);
    expect(mocks.createExpenseWithGroup).toHaveBeenCalledTimes(1);
    expect(mocks.replace).not.toHaveBeenCalled();
  });
});

describe("a draft left from another visit", () => {
  beforeEach(() => {
    const draft = useDraftStore.getState();
    draft.setCurrentUser(me);
    draft.createExpense("Aluguel", "single_amount");
    draft.updateExpense({ totalAmountInput: 8000 });
  });

  it("is untouched by what is typed, and only gives way after asking", async () => {
    const user = userEvent.setup();
    render(<NewBillPage />);
    expect(await screen.findByRole("status", { name: "Rascunho Aluguel" })).toBeInTheDocument();
    await answerWhat(user, "Uber", "20");
    expect(useDraftStore.getState().expense?.title).toBe("Aluguel");

    await user.click(button("OK"));
    await user.click(button("Manter rascunho"));
    expect(await nameField()).toHaveValue("Uber");
    expect(useDraftStore.getState().totalAmountInput).toBe(8000);

    await user.click(button("OK"));
    await user.click(button("Descartar rascunho"));
    expect(await screen.findByRole("heading", { name: "Com quem?" })).toBeInTheDocument();
    expect(useDraftStore.getState().expense?.title).toBe("Uber");
    expect(useDraftStore.getState().totalAmountInput).toBe(2000);
  });

  it("goes on from the first question it has no answer for", async () => {
    const user = userEvent.setup();
    render(<NewBillPage />);
    await user.click(await screen.findByRole("button", { name: "Continuar" }));
    expect(screen.getByRole("heading", { name: "Com quem?" })).toBeInTheDocument();
    expect(button(/^Mudar Aluguel/)).toBeInTheDocument();
  });

  it("warns that the typed bill is lost when leaving, because the draft kept is the other one", async () => {
    const user = userEvent.setup();
    render(<NewBillPage />);
    await answerWhat(user, "Uber", "20");
    await user.click(button("Fechar"));
    expect(await screen.findByRole("dialog")).toHaveTextContent("Só «Aluguel» fica no rascunho.");
    await user.click(button("Sair"));
    expect(mocks.push).toHaveBeenCalledWith("/app");
    expect(useDraftStore.getState().expense?.title).toBe("Aluguel");
  });
});
