import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setDraftOwner } from "@/expenses/application/draft-owner";
import { useDraftStore } from "@/expenses/application/draft-store";
import "@/expenses/ui/wizard/type-step";
import { runBackHandlers } from "@/shared/device/back-handler";
import { useAppStore } from "@/store/app-store";
import { makeExpenseDetail, makeUserParticipant } from "@/test/fixtures";
import { me, namedMember, readyReads, snapshot } from "@/test/store-fixtures";
import NewBillPage from "./page";

const mocks = vi.hoisted(() => ({
  search: new URLSearchParams(),
  router: { push: vi.fn(), replace: vi.fn() },
  createExpense: vi.fn(),
  editExpense: vi.fn(),
  inviteMember: vi.fn(),
  startDirectMessage: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => mocks.router,
  useSearchParams: () => mocks.search,
}));
vi.mock("@/expenses/application/load-expenses", () => ({ loadExpense: vi.fn(async () => undefined) }));
vi.mock("@/expenses/application/save-expense", () => ({
  createExpense: mocks.createExpense,
  editExpense: mocks.editExpense,
  expenseGroupId: vi.fn(async () => "g1"),
}));
vi.mock("@/ledger/application/write-intent", () => ({
  createWriteSlot: () => ({
    run: (_key: string, make: () => Promise<unknown>, send: (intent: unknown) => unknown) => make().then(send),
  }),
  newEditIntent: (input: unknown) => input,
}));
vi.mock("@/expenses/application/create-expense-with-group", () => ({ createExpenseWithGroup: vi.fn() }));
vi.mock("@/groups/application/start-direct-message", () => ({
  dmErrorMessage: (error: unknown) => String(error),
  startDirectMessage: mocks.startDirectMessage,
}));
vi.mock("@/groups/application/invite-member", () => ({ inviteMember: mocks.inviteMember }));
vi.mock("react-hot-toast", () => ({ default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

const alice = namedMember(me.id, "accepted", me.name);
const nina = namedMember("user-2", "accepted", "Nina Prado");
const otavio = namedMember("user-3", "accepted", "Otávio Luz");

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const textbox = (name: string) => screen.getByRole("textbox", { name });

function answer<Value>() {
  const { promise, resolve } = Promise.withResolvers<Value>();
  return {
    promise,
    give: (value: Value) =>
      act(async () => {
        resolve(value);
        await promise;
      }),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mocks.search = new URLSearchParams();
  mocks.createExpense.mockResolvedValue({ groupId: "dm-1", ledgerVersion: 1, eventId: 1, expenseId: "exp-new" });
  mocks.editExpense.mockResolvedValue({ groupId: "g1", ledgerVersion: 2, eventId: 2, expenseId: "exp-1" });
  useDraftStore.getState().reset();
  useAppStore.getState().reset();
  useAppStore.setState({
    me,
    bootstrapStatus: "ready",
    groups: {
      g1: snapshot("g1", { group: { ...snapshot("g1").group, name: "Samba" }, members: [alice, nina, otavio] }),
      g2: snapshot("g2", { group: { ...snapshot("g2").group, name: "Casa" }, members: [alice, nina] }),
    },
    groupOrder: ["g1", "g2"],
    ledgerRead: readyReads("g1", "g2"),
  });
  setDraftOwner(me.id);
});

async function changeTotalUnlessInert(user: UserEvent, title: string, amount: string) {
  const head = button(new RegExp(`^Mudar ${title}`));
  if (head.closest("[inert]")) return;
  await user.click(head);
  await user.clear(textbox("Valor total"));
  await user.type(textbox("Valor total"), amount);
  await user.click(button("OK"));
}

function recordedFeijoada() {
  const people = [alice.user, nina.user, otavio.user];
  const shares = [6178, 6177, 6177];
  const paid = [18_532, 0, 0];
  const detail = makeExpenseDetail({
    expense: { id: "exp-1", groupId: "g1", creatorId: me.id, currentVersionNo: 1, lastRecordedVersionNo: 1 },
    current: {
      versionNo: 1,
      title: "Feijoada",
      expenseType: "single_amount",
      totalCents: 18_532,
      serviceFeeBasisPoints: 0,
      payload: {
        items: [],
        itemAssignments: null,
        participants: people.map((person) => ({ kind: "user", userId: person.id })),
        shares,
        payers: [{ participantIndex: 0, amountCents: 18_532 }],
        splitMethod: "equal",
      },
    },
    participants: people.map((person, index) =>
      makeUserParticipant(index, shares[index], paid[index], { ...person, avatarUrl: null }),
    ),
  });
  useAppStore.setState({
    expenseDetails: { "exp-1": detail },
    expenseHealth: {
      "exp-1": {
        invalidLatest: false,
        unsupported: false,
        contentInconsistent: false,
        chainValid: true,
        lastRecordedVersionNo: 1,
      },
    },
  });
  mocks.search = new URLSearchParams("edit=exp-1");
}

function draftWithNina() {
  const draft = useDraftStore.getState();
  draft.setCurrentUser(me);
  draft.createExpense("Uber", "single_amount");
  draft.updateExpense({ totalAmountInput: 5278 });
  draft.addParticipant(nina.user);
  mocks.search = new URLSearchParams("resume=1");
}

async function saveAndWaitForConversation(user: UserEvent) {
  const conversation = answer<{ groupId: string; created: boolean }>();
  mocks.startDirectMessage.mockReturnValue(conversation.promise);
  await user.click(await screen.findByRole("button", { name: "Salvar conta" }));
  await waitFor(() => expect(mocks.startDirectMessage).toHaveBeenCalledTimes(1));
  return { openConversation: () => conversation.give({ groupId: "dm-1", created: true }) };
}

describe("a bill that is being saved", () => {
  it("shows the total that was sent while an edit is saved", async () => {
    recordedFeijoada();
    const landed = answer<unknown>();
    mocks.editExpense.mockReturnValue(landed.promise);
    const user = userEvent.setup();
    render(<NewBillPage />);
    await screen.findByRole("button", { name: /^Mudar Feijoada/ });
    await changeTotalUnlessInert(user, "Feijoada", "253,27");
    await user.click(button("Salvar alterações"));
    await waitFor(() => expect(mocks.editExpense).toHaveBeenCalledTimes(1));

    await changeTotalUnlessInert(user, "Feijoada", "278,53");

    expect(mocks.editExpense.mock.calls[0][0]).toMatchObject({
      header: { totalCents: 25_327 },
      payload: { shares: [8443, 8442, 8442] },
    });
    expect(button(/^Mudar Feijoada/)).toHaveTextContent(/R\$\s253,27/);
  });

  it("shows the total that is recorded while a new bill waits for its conversation", async () => {
    draftWithNina();
    const user = userEvent.setup();
    render(<NewBillPage />);
    const { openConversation } = await saveAndWaitForConversation(user);

    await changeTotalUnlessInert(user, "Uber", "87,25");
    const shown = button(/^Mudar Uber/).textContent;
    await openConversation();

    await waitFor(() => expect(mocks.createExpense).toHaveBeenCalledTimes(1));
    expect(mocks.createExpense.mock.calls[0][0]).toMatchObject({
      groupId: "dm-1",
      header: { totalCents: 5278 },
      payload: { shares: [2639, 2639] },
    });
    expect(shown).toMatch(/R\$\s52,78/);
  });

  it("asks before leaving, instead of going back to who is in it", async () => {
    const user = userEvent.setup();
    render(<NewBillPage />);
    await user.type(await screen.findByRole("textbox", { name: "Nome da conta" }), "Uber");
    await user.type(textbox("Valor total"), "52,78");
    await user.click(button("OK"));
    await user.click(button("Nina"));
    await user.click(button("Continuar com Nina"));
    expect(button("Voltar")).toBeEnabled();
    await saveAndWaitForConversation(user);
    expect(button("Voltar")).toBeDisabled();

    act(() => {
      runBackHandlers();
    });

    expect(screen.queryByRole("heading", { name: "Com quem?" })).not.toBeInTheDocument();
    expect(await screen.findByRole("dialog")).toHaveTextContent("Sair desta conta?");
  });

  it("is not recorded over the bill started after it was discarded", async () => {
    draftWithNina();
    const user = userEvent.setup();
    const first = render(<NewBillPage />);
    const { openConversation } = await saveAndWaitForConversation(user);
    first.unmount();

    mocks.search = new URLSearchParams("groupId=g1");
    render(<NewBillPage />);
    await user.type(await screen.findByRole("textbox", { name: "Nome da conta" }), "Mercado");
    await user.type(textbox("Valor total"), "185,32");
    await user.click(button("OK"));
    await user.click(button("Descartar rascunho"));
    await openConversation();

    expect(mocks.createExpense).not.toHaveBeenCalled();
    expect(useDraftStore.getState()).toMatchObject({
      expense: { title: "Mercado", groupId: "g1" },
      totalAmountInput: 18_532,
      pendingCreate: null,
    });
  });

  it("is still recorded when it was left as it was", async () => {
    draftWithNina();
    const user = userEvent.setup();
    const page = render(<NewBillPage />);
    const { openConversation } = await saveAndWaitForConversation(user);
    page.unmount();
    await openConversation();

    await waitFor(() => expect(mocks.createExpense).toHaveBeenCalledTimes(1));
    expect(mocks.createExpense.mock.calls[0][0]).toMatchObject({ groupId: "dm-1", header: { totalCents: 5278 } });
  });

  it("records no edit and invites nobody else when it is discarded while people are being invited", async () => {
    recordedFeijoada();
    const invited = answer<unknown>();
    mocks.inviteMember.mockReturnValue(invited.promise);
    const user = userEvent.setup();
    const first = render(<NewBillPage />);
    await screen.findByRole("button", { name: /^Mudar Feijoada/ });
    act(() => {
      useDraftStore.getState().addParticipant(namedMember("user-8", "accepted", "Ravi Melo").user);
      useDraftStore.getState().addParticipant(namedMember("user-9", "accepted", "Lia Couto").user);
    });
    await user.click(button("Salvar alterações"));
    await waitFor(() => expect(mocks.inviteMember).toHaveBeenCalledTimes(1));
    first.unmount();

    render(<NewBillPage />);
    await screen.findByRole("heading", { name: "Descartar a edição de «Feijoada»?" });
    await user.click(button("Descartar rascunho"));
    await screen.findByRole("button", { name: /^Mudar Feijoada/ });
    await invited.give({});

    expect(mocks.inviteMember.mock.calls).toEqual([["g1", "user-8"]]);
    expect(mocks.editExpense).not.toHaveBeenCalled();
    expect(button(/^Mudar Feijoada/)).toHaveTextContent(/R\$\s185,32/);
  });

  it("goes to the group picked after it was opened again, not to the conversation", async () => {
    draftWithNina();
    const user = userEvent.setup();
    const first = render(<NewBillPage />);
    const { openConversation } = await saveAndWaitForConversation(user);
    first.unmount();

    render(<NewBillPage />);
    await user.click(await screen.findByRole("button", { name: /^Com Nina/ }));
    await user.click(button("Casa"));
    await openConversation();
    expect(mocks.createExpense).not.toHaveBeenCalled();

    await user.click(button("Salvar conta"));
    await waitFor(() => expect(mocks.createExpense).toHaveBeenCalledTimes(1));
    expect(mocks.createExpense.mock.calls[0][0]).toMatchObject({ groupId: "g2", payload: { shares: [2639, 2639] } });
  });

  it("is not recorded without somebody added since, even before they have an item", async () => {
    const draft = useDraftStore.getState();
    draft.setCurrentUser(me);
    draft.createExpense("Boteco", "itemized");
    draft.addParticipant(nina.user);
    draft.addItem({ description: "Porção", quantity: 1000, unitPriceCents: 4570, totalPriceCents: 4570 });
    draft.assignItemsEqually([useDraftStore.getState().items[0].id], [me.id, "user-2"]);
    mocks.search = new URLSearchParams("resume=1");
    const user = userEvent.setup();
    const first = render(<NewBillPage />);
    const { openConversation } = await saveAndWaitForConversation(user);
    first.unmount();

    render(<NewBillPage />);
    await user.click(await screen.findByRole("button", { name: /^Com Nina/ }));
    await user.click(button("Otávio"));
    await openConversation();

    expect(mocks.createExpense).not.toHaveBeenCalled();
    expect(useDraftStore.getState().participants.map(({ id }) => id)).toEqual(["user-1", "user-2", "user-3"]);
  });

  it("waits for another tap when the draft was opened again and changed", async () => {
    draftWithNina();
    const user = userEvent.setup();
    const first = render(<NewBillPage />);
    const { openConversation } = await saveAndWaitForConversation(user);
    first.unmount();

    render(<NewBillPage />);
    await screen.findByRole("button", { name: /^Mudar Uber/ });
    await changeTotalUnlessInert(user, "Uber", "87,25");
    await openConversation();
    expect(mocks.createExpense).not.toHaveBeenCalled();

    await user.click(button("Salvar conta"));
    await waitFor(() => expect(mocks.createExpense).toHaveBeenCalledTimes(1));
    expect(mocks.createExpense.mock.calls[0][0]).toMatchObject({
      header: { totalCents: 8725 },
      payload: { shares: [4363, 4362] },
    });
  });
});
