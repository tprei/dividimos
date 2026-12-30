import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useDraftStore } from "@/expenses/application/draft-store";
import type { GroupGuest } from "@/ledger/domain/spending";
import { useAppStore } from "@/store/app-store";
import { me, namedMember, readyReads, snapshot } from "@/test/store-fixtures";
import NewBillPage from "./page";
import "@/expenses/ui/wizard/type-step";

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  search: new URLSearchParams(),
  createExpense: vi.fn(),
  loadGroup: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: mocks.replace }),
  useSearchParams: () => mocks.search,
}));
vi.mock("@/groups/application/load-group", () => ({ loadGroup: mocks.loadGroup }));
vi.mock("@/expenses/application/load-expenses", () => ({ loadExpense: vi.fn(async () => undefined) }));
vi.mock("@/expenses/application/save-expense", () => ({
  createExpense: mocks.createExpense,
  editExpense: vi.fn(),
  expenseGroupId: vi.fn(async () => "g1"),
}));
vi.mock("@/expenses/application/create-expense-with-group", () => ({ createExpenseWithGroup: vi.fn() }));
vi.mock("@/groups/application/start-direct-message", () => ({ dmErrorMessage: String, startDirectMessage: vi.fn() }));
vi.mock("@/groups/application/invite-member", () => ({ inviteMember: vi.fn() }));
vi.mock("react-hot-toast", () => ({ default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

const JOAO = "10000000-0000-4000-8000-000000000001";
const BIA = "10000000-0000-4000-8000-000000000002";
const guests: GroupGuest[] = [
  { id: JOAO, displayName: "João", expenseId: "boat", billCount: 2, onLastBill: true },
  { id: BIA, displayName: "Bia", expenseId: "breakfast", billCount: 1 },
];

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const tile = (name: RegExp) => within(screen.getByRole("list", { name: /^Quem/ })).getByRole("button", { name });

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mocks.search = new URLSearchParams("groupId=g1");
  mocks.createExpense.mockResolvedValue({ groupId: "g1", ledgerVersion: 1, eventId: 1, expenseId: "exp-1" });
  useDraftStore.getState().reset();
  useAppStore.getState().reset();
  useAppStore.setState({
    me,
    groups: {
      g1: snapshot("g1", {
        group: { ...snapshot("g1").group, name: "Viagem" },
        members: [namedMember(me.id, "accepted", me.name), namedMember("user-2", "accepted", "Bob Reis")],
        guests,
      }),
    },
    groupOrder: ["g1"],
    ledgerRead: readyReads("g1"),
    bootstrapStatus: "ready",
  });
});

/** The app was just opened: it knows the group and its members, but not its bills. */
function holdGroupRead() {
  const answer = Promise.withResolvers<void>();
  const { g1 } = useAppStore.getState().groups;
  useAppStore.setState({ groups: { g1: { ...g1, guests: [] } }, ledgerRead: {} });
  mocks.loadGroup.mockReturnValue(answer.promise);
  return {
    arrive: () => act(async () => {
      useAppStore.setState({ groups: { g1 }, ledgerRead: readyReads("g1") });
      answer.resolve();
    }),
    fail: () => act(async () => answer.reject(new Error("offline"))),
  };
}

async function openBill(user: UserEvent, amount: string) {
  render(<NewBillPage />);
  await user.type(await screen.findByRole("textbox", { name: "Nome da conta" }), "Barco");
  await user.type(screen.getByRole("textbox", { name: "Valor total" }), amount);
  await user.click(button("OK"));
}

async function savedPayload(user: UserEvent) {
  await user.click(button("Salvar conta"));
  await waitFor(() => expect(mocks.createExpense).toHaveBeenCalledTimes(1));
  return mocks.createExpense.mock.calls[0][0].payload;
}

describe("a new bill in a group with guests", () => {
  it("comes with who was on the last one, as the same guest, who needs no new link", async () => {
    const user = userEvent.setup();
    await openBill(user, "90");

    expect(button(/^Com Viagem/)).toHaveAccessibleName(/3 pessoas/);
    expect(screen.queryByText(/mandar o link/)).not.toBeInTheDocument();
    expect(await savedPayload(user)).toMatchObject({
      participants: [
        { kind: "user", userId: me.id },
        { kind: "user", userId: "user-2" },
        { kind: "guest", guestId: JOAO, displayName: "João" },
      ],
      shares: [3000, 3000, 3000],
    });
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/app/bill/exp-1"));
  });

  it("waits to know who was on the last one before it can be saved", async () => {
    const read = holdGroupRead();
    const user = userEvent.setup();
    await openBill(user, "90");

    expect(screen.getByText("Vendo quem estava na última conta…")).toBeVisible();
    expect(button("Salvar conta")).toBeDisabled();
    expect(screen.queryByText(/pessoas|45,00/)).not.toBeInTheDocument();

    await read.arrive();
    expect(screen.queryByText("Vendo quem estava na última conta…")).not.toBeInTheDocument();
    expect(button(/^Com Viagem/)).toHaveAccessibleName(/3 pessoas/);
    expect((await savedPayload(user)).shares).toEqual([3000, 3000, 3000]);
  });

  it("goes on without the group's guests when they cannot be read", async () => {
    const read = holdGroupRead();
    const user = userEvent.setup();
    await openBill(user, "90");
    await read.fail();

    expect(button(/^Com Viagem/)).toHaveAccessibleName(/2 pessoas/);
    expect((await savedPayload(user)).shares).toEqual([4500, 4500]);
  });

  it("keeps the group's other guests one tap away", async () => {
    const user = userEvent.setup();
    await openBill(user, "100");
    await user.click(button(/^Divide/));

    expect(tile(/^Bia/)).toHaveTextContent("fora");
    await user.click(tile(/^Bia/));
    expect(tile(/^Bia/)).toHaveTextContent(/R\$\s25,00/);
    await user.click(tile(/^João/));
    expect(tile(/^João/)).toHaveTextContent("fora");

    expect(button(/^Com Viagem/)).toHaveAccessibleName(/3 pessoas/);
    const { participants } = await savedPayload(user);
    expect(participants.slice(2)).toEqual([{ kind: "guest", guestId: BIA, displayName: "Bia" }]);
  });

  it("offers nobody from an older read, who may have an account by now", async () => {
    const user = userEvent.setup();
    await openBill(user, "90");
    await act(async () => useAppStore.setState({ ledgerRead: { g1: { kind: "stale", lastSeq: 1 } } }));
    await user.click(button(/^Divide/));

    expect(tile(/^João/)).toHaveTextContent(/R\$\s30,00/);
    expect(screen.queryByRole("button", { name: /^Bia/ })).not.toBeInTheDocument();
    expect(button(/^Com Viagem/)).toHaveAccessibleName(/3 pessoas ?Trocar$/);
    expect((await savedPayload(user)).shares).toEqual([3000, 3000, 3000]);
  });

  it("asks with whom without telling the group's guests apart from the group", async () => {
    const user = userEvent.setup();
    await openBill(user, "90");
    await user.click(button(/^Com Viagem/));

    const picks = within(screen.getByRole("list", { name: "Pessoas" }));
    expect(picks.queryByRole("button", { name: /João|Bia/ })).not.toBeInTheDocument();
    expect(button("Continuar com Viagem")).toBeInTheDocument();
    await user.click(picks.getByRole("button", { name: "Outra pessoa" }));
    await user.type(screen.getByRole("textbox", { name: "Adicionar pessoas" }), "Mari");
    await user.click(button("Adicionar Mari como convidado"));
    expect(within(screen.getByRole("list", { name: "Pessoas" })).getByRole("button", { name: "Mari" })).toBeInTheDocument();
    expect(button("Continuar com Viagem, mais Mari")).toBeInTheDocument();
  });

  it("lets each guest of the group in and out of a bill by items", async () => {
    const user = userEvent.setup();
    render(<NewBillPage />);
    await user.type(await screen.findByRole("textbox", { name: "Nome da conta" }), "Boteco");
    await user.click(button("Por item"));
    await user.type(screen.getByRole("textbox", { name: "Nome do item novo" }), "Pizza");
    await user.type(screen.getByRole("textbox", { name: "Preço unitário" }), "30");
    await user.click(button("Adicionar"));
    await user.click(button("Continuar"));

    await user.click(tile(/^João/));
    expect(tile(/^João/)).toHaveTextContent("fora");
    await user.click(tile(/^João/));
    await user.click(tile(/^Bia/));
    await user.click(button("Tudo igual pra todos"));

    const { participants } = await savedPayload(user);
    expect(participants.slice(2).map(({ guestId }: { guestId: string }) => guestId)).toEqual([JOAO, BIA]);
  });

  it("hands a link only to the guest who is new in the group", async () => {
    const user = userEvent.setup();
    await openBill(user, "120");
    await user.click(button(/^Divide/));
    await user.click(button("Outra pessoa"));
    await user.type(screen.getByRole("textbox", { name: "Adicionar pessoas" }), "Mari");
    await user.click(button("Adicionar Mari como convidado"));

    expect(button(/^Com Viagem/)).toHaveAccessibleName(/4 pessoas, com Mari/);
    expect(screen.getByText("Depois de salvar, é só mandar o link pra Mari.")).toBeInTheDocument();
    await user.click(button("Salvar conta"));
    const linkRows = within(await screen.findByRole("list", { name: "Convidados" })).getAllByRole("listitem");
    expect(linkRows).toHaveLength(1);
    expect(linkRows[0]).toHaveTextContent(/Mari.*parte de R\$\s30,00/);
  });
});
