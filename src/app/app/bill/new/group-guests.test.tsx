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
  { id: JOAO, displayName: "João", expenseId: "boat", billCount: 2 },
  { id: BIA, displayName: "Bia", expenseId: "breakfast", billCount: 1 },
];
const WAITING = "Carregando as pessoas…";
const UNREAD = "Não deu pra carregar os convidados";

const button = (name: string | RegExp) => screen.getByRole("button", { name });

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
        lastBillPeople: [me.id, "user-2", JOAO],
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
  useAppStore.setState({ groups: { g1: { ...g1, guests: [], lastBillPeople: [] } }, ledgerRead: {} });
  mocks.loadGroup.mockReturnValue(answer.promise);
  return {
    arrive: () =>
      act(async () => {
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

    expect(screen.getByText(WAITING)).toBeVisible();
    expect(button("Salvar conta")).toBeDisabled();
    expect(screen.queryByText(/45,00/)).not.toBeInTheDocument();

    await read.arrive();
    expect(screen.queryByText(WAITING)).not.toBeInTheDocument();
    expect((await savedPayload(user)).shares).toEqual([3000, 3000, 3000]);
  });

  it("cannot be saved while the group's guests could not be read, until the host tries again", async () => {
    const read = holdGroupRead();
    const user = userEvent.setup();
    await openBill(user, "90");
    await read.fail();

    expect(screen.getByRole("alert")).toHaveTextContent(UNREAD);
    expect(button("Salvar conta")).toBeDisabled();

    mocks.loadGroup.mockReturnValue(new Promise(() => undefined));
    await user.click(button("Tentar de novo"));
    expect(button("Tentando…")).toHaveAttribute("aria-busy", "true");
    await read.arrive();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect((await savedPayload(user)).shares).toEqual([3000, 3000, 3000]);
  });

  it.each([
    { where: "on the bill", goOn: ["Seguir sem eles"] },
    { where: "where the people are picked", goOn: [/^Com Viagem/, "Continuar só com Bob"] },
  ])("goes on without the group's guests only when the host says so $where", async ({ goOn }) => {
    const read = holdGroupRead();
    const user = userEvent.setup();
    await openBill(user, "90");
    await read.fail();
    for (const name of goOn) await user.click(button(name));
    // The guests are read right before the save, and still nobody comes in alone.
    await read.arrive();

    expect((await savedPayload(user)).shares).toEqual([4500, 4500]);
  });

  it("leaves a division the host made alone when the guests are read later", async () => {
    const read = holdGroupRead();
    const user = userEvent.setup();
    await openBill(user, "90");
    act(() =>
      useDraftStore.getState().splitBillByFixed([
        { userId: me.id, amountCents: 6000 },
        { userId: "user-2", amountCents: 3000 },
      ]),
    );
    await read.arrive();

    expect(await savedPayload(user)).toMatchObject({
      participants: [
        { kind: "user", userId: me.id },
        { kind: "user", userId: "user-2" },
      ],
      shares: [6000, 3000],
    });
  });

  it("shows the guests loading next to the members", async () => {
    const read = holdGroupRead();
    const user = userEvent.setup();
    await openBill(user, "90");
    await user.click(button(/^Com Viagem/));

    expect(screen.getByText("Carregando os convidados do grupo")).toBeInTheDocument();
    await read.arrive();
    expect(screen.queryByText("Carregando os convidados do grupo")).not.toBeInTheDocument();
    const known = within(screen.getByRole("list", { name: "Convidados" }));
    expect(known.getByRole("button", { name: /^João/ })).toHaveAttribute("aria-pressed", "true");
    expect(known.getByRole("button", { name: /^Bia/ })).toHaveAttribute("aria-pressed", "false");
  });

  it("keeps who is in it while the group is read again", async () => {
    const user = userEvent.setup();
    await openBill(user, "90");
    await act(async () => useAppStore.setState({ ledgerRead: { g1: { kind: "stale", lastSeq: 1 } } }));

    expect(screen.queryByText(WAITING)).not.toBeInTheDocument();
    expect((await savedPayload(user)).shares).toEqual([3000, 3000, 3000]);
  });

  it("hands a link only to the guest who is new in the group", async () => {
    const user = userEvent.setup();
    await openBill(user, "120");
    await user.click(button(/^Com Viagem/));
    await user.click(button("Novo convidado"));
    await user.type(screen.getByRole("textbox", { name: "Novo convidado" }), "Mari");
    await user.click(button("Continuar com 3 pessoas"));

    await user.click(button("Salvar conta"));
    const linkRows = within(await screen.findByRole("list", { name: "Convidados" })).getAllByRole("listitem");
    expect(linkRows).toHaveLength(1);
    expect(linkRows[0]).toHaveTextContent(/Mari.*parte de R\$\s30,00/);
  });
});
