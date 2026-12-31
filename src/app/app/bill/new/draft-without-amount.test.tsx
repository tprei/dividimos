import { render, screen, waitFor, within, type RenderResult } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setDraftOwner } from "@/expenses/application/draft-owner";
import { useDraftStore } from "@/expenses/application/draft-store";
import "@/expenses/ui/wizard/type-step";
import type { DivisionMethod } from "@/ledger/domain/expense-record";
import { useAppStore } from "@/store/app-store";
import { makeExpenseDetail, makeUserParticipant } from "@/test/fixtures";
import { dmSnapshotWith, me, namedMember, readyReads, snapshot } from "@/test/store-fixtures";
import NewBillPage from "./page";

const mocks = vi.hoisted(() => ({
  search: new URLSearchParams(),
  router: { push: vi.fn(), replace: vi.fn() },
  createExpense: vi.fn(),
  editExpense: vi.fn(),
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
  startDirectMessage: vi.fn(),
}));
vi.mock("@/groups/application/invite-member", () => ({ inviteMember: vi.fn() }));
vi.mock("react-hot-toast", () => ({ default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

const alice = namedMember(me.id, "accepted", me.name);
const noemia = namedMember("user-2", "accepted", "Noêmia Arruda");
const ubirajara = namedMember("user-3", "accepted", "Ubirajara Paz");
const jandira = namedMember("user-4", "accepted", "Jandira Teles");

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const textbox = (name: string) => screen.getByRole("textbox", { name });
const openAnswer = (title: string) => screen.findByRole("button", { name: new RegExp(`^Mudar ${title},`) });
const tile = (grid: string, name: string) =>
  within(screen.getByRole("list", { name: grid })).getByRole("button", { name });

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mocks.search = new URLSearchParams();
  mocks.createExpense.mockResolvedValue({ groupId: "g1", ledgerVersion: 1, eventId: 1, expenseId: "exp-new" });
  mocks.editExpense.mockResolvedValue({ groupId: "g1", ledgerVersion: 2, eventId: 2, expenseId: "exp-1" });
  useDraftStore.getState().reset();
  useAppStore.getState().reset();
  useAppStore.setState({
    me,
    bootstrapStatus: "ready",
    groups: {
      g1: snapshot("g1", {
        group: { ...snapshot("g1").group, name: "Praia de julho" },
        members: [alice, noemia, ubirajara],
      }),
      g2: snapshot("g2", { group: { ...snapshot("g2").group, name: "Casa nova" }, members: [alice] }),
      g3: snapshot("g3", { group: { ...snapshot("g3").group, name: "Trilha" }, members: [alice, jandira] }),
      dm1: dmSnapshotWith("dm1", [alice, noemia]),
    },
    groupOrder: ["g1", "g2", "g3", "dm1"],
    ledgerRead: readyReads("g1", "g2", "g3", "dm1"),
  });
  setDraftOwner(me.id);
});

function recordedMoqueca(bill: { shares: number[]; paid: number[]; method: DivisionMethod }) {
  const people = [alice.user, noemia.user, ubirajara.user];
  const detail = makeExpenseDetail({
    expense: { id: "exp-1", groupId: "g1", creatorId: me.id, currentVersionNo: 1, lastRecordedVersionNo: 1 },
    current: {
      versionNo: 1,
      title: "Moqueca",
      expenseType: "single_amount",
      totalCents: 60_553,
      serviceFeeBasisPoints: 0,
      payload: {
        items: [],
        itemAssignments: null,
        participants: people.map((person) => ({ kind: "user", userId: person.id })),
        shares: bill.shares,
        payers: bill.paid.flatMap((amountCents, participantIndex) =>
          amountCents > 0 ? [{ participantIndex, amountCents }] : [],
        ),
        splitMethod: bill.method,
      },
    },
    participants: people.map((person, index) =>
      makeUserParticipant(index, bill.shares[index], bill.paid[index], { ...person, avatarUrl: null }),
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

async function newMoquecaPaidByNoemia(user: UserEvent) {
  const page = render(<NewBillPage />);
  await user.type(await screen.findByRole("textbox", { name: "Nome da conta" }), "Moqueca");
  await user.type(textbox("Valor total"), "605,53");
  await user.click(button("OK"));
  await user.click(button("Praia de julho"));
  await user.click(button(/^Pagou Você/));
  await user.click(tile("Quem pagou", "Noêmia"));
  expect(button(/^Pagou Noêmia/)).toBeInTheDocument();
  return page;
}

async function saveWithOneItem(user: UserEvent) {
  await user.click(await screen.findByRole("button", { name: "Continuar" }));
  await user.type(textbox("Nome do item novo"), "Moqueca para três");
  await user.type(textbox("Preço unitário"), "312,23");
  await user.click(button("Adicionar"));
  await user.click(button("Continuar"));
  await user.click(button("Tudo igual pra todos"));
  await user.click(button("Salvar conta"));
  await waitFor(() => expect(mocks.createExpense).toHaveBeenCalledTimes(1));
  return mocks.createExpense.mock.calls[0][0];
}

async function leaveAndReload(user: UserEvent, page: RenderResult) {
  await user.click(button("Fechar"));
  await user.click(button("Sair e guardar"));
  page.unmount();
  const key = useDraftStore.persist.getOptions().name ?? "";
  const kept = localStorage.getItem(key) ?? "";
  useDraftStore.getState().reset();
  localStorage.setItem(key, kept);
  await useDraftStore.persist.rehydrate();
  render(<NewBillPage />);
}

async function reopenEditAndType(user: UserEvent, page: RenderResult, amount: string) {
  await leaveAndReload(user, page);
  await user.click(await screen.findByRole("button", { name: "Manter rascunho" }));
  await user.click(await openAnswer("Moqueca"));
  await user.type(textbox("Valor total"), amount);
  await user.click(button("OK"));
  await user.click(button("Salvar alterações"));
  await waitFor(() => expect(mocks.editExpense).toHaveBeenCalledTimes(1));
  return mocks.editExpense.mock.calls[0][0];
}

describe("a bill left while it had no amount", () => {
  it("still knows who paid after turning into a list of items", async () => {
    const user = userEvent.setup();
    const page = await newMoquecaPaidByNoemia(user);
    await user.click(await openAnswer("Moqueca"));
    await user.click(button("Por item"));
    await leaveAndReload(user, page);

    const { header, payload } = await saveWithOneItem(user);

    expect(header.totalCents).toBe(34_345);
    expect(payload.payers).toEqual([{ participantIndex: 1, amountCents: 34_345 }]);
  });

  it.each([
    { name: "Você", participantIndex: 0 },
    { name: "Ubirajara", participantIndex: 2 },
  ])("goes by $name when they were picked as who paid while there was no item", async ({ name, participantIndex }) => {
    const user = userEvent.setup();
    const page = await newMoquecaPaidByNoemia(user);
    await user.click(await openAnswer("Moqueca"));
    await user.click(button("Por item"));
    await user.click(button(/^Pagou Noêmia/));
    await user.click(tile("Quem pagou", name));
    await leaveAndReload(user, page);

    const { payload } = await saveWithOneItem(user);

    expect(payload.payers).toEqual([{ participantIndex, amountCents: 34_345 }]);
  });

  it("keeps the percentages of who paid when they were typed while there was no item", async () => {
    const user = userEvent.setup();
    const page = await newMoquecaPaidByNoemia(user);
    await user.click(await openAnswer("Moqueca"));
    await user.click(button("Por item"));
    await user.click(button(/^Pagou Noêmia/));
    await user.click(button("Mais de uma pessoa pagou"));
    await user.click(tile("Quem pagou", "Você"));
    await user.click(screen.getByRole("radio", { name: "%" }));
    const mine = textbox("Percentual que Alice pagou");
    await user.clear(mine);
    await user.type(mine, "70");
    await leaveAndReload(user, page);

    const { payload } = await saveWithOneItem(user);

    expect(payload.payers).toEqual([
      { participantIndex: 0, amountCents: 24_042 },
      { participantIndex: 1, amountCents: 10_303 },
    ]);
  });

  it("still knows who paid when the total is typed again", async () => {
    const user = userEvent.setup();
    const page = await newMoquecaPaidByNoemia(user);
    await user.click(await openAnswer("Moqueca"));
    await user.clear(textbox("Valor total"));
    await leaveAndReload(user, page);

    await user.click(await screen.findByRole("button", { name: "Continuar" }));
    await user.type(textbox("Valor total"), "312,23");
    await user.click(button("OK"));
    await user.click(button("Salvar conta"));

    await waitFor(() => expect(mocks.createExpense).toHaveBeenCalledTimes(1));
    const { payload } = mocks.createExpense.mock.calls[0][0];
    expect(payload.shares).toEqual([10_408, 10_408, 10_407]);
    expect(payload.payers).toEqual([{ participantIndex: 1, amountCents: 31_223 }]);
  });

  it("does not put the person editing a recorded bill in the place of who paid it", async () => {
    recordedMoqueca({ shares: [20_185, 20_184, 20_184], paid: [0, 60_553, 0], method: "equal" });
    const user = userEvent.setup();
    const page = render(<NewBillPage />);
    await user.click(await openAnswer("Moqueca"));
    await user.clear(textbox("Valor total"));

    const { payload } = await reopenEditAndType(user, page, "312,23");

    expect(payload.shares).toEqual([10_408, 10_408, 10_407]);
    expect(payload.payers).toEqual([{ participantIndex: 1, amountCents: 31_223 }]);
  });

  it.each([
    { erased: "at once", keys: "{Backspace}" },
    { erased: "digit by digit", keys: "{End}{Backspace>6/}" },
  ])(
    "keeps the proportion of what each person was given and paid when the total is erased $erased",
    async ({ keys }) => {
      recordedMoqueca({ shares: [25_000, 21_040, 14_513], paid: [20_000, 40_553, 0], method: "fixed" });
      const user = userEvent.setup();
      const page = render(<NewBillPage />);
      await user.click(await openAnswer("Moqueca"));
      await user.tripleClick(textbox("Valor total"));
      await user.keyboard(keys);
      expect(textbox("Valor total")).toHaveValue("");

      const { payload } = await reopenEditAndType(user, page, "312,23");

      expect(payload.shares).toEqual([12_891, 10_849, 7_483]);
      expect(payload.payers).toEqual([
        { participantIndex: 0, amountCents: 10_313 },
        { participantIndex: 1, amountCents: 20_910 },
      ]);
    },
  );

  it("keeps what each person paid when somebody comes in while there is no total", async () => {
    recordedMoqueca({ shares: [20_185, 20_184, 20_184], paid: [20_000, 40_553, 0], method: "equal" });
    const user = userEvent.setup();
    const page = render(<NewBillPage />);
    await user.click(await openAnswer("Moqueca"));
    await user.clear(textbox("Valor total"));
    await user.click(button(/^Divide/));
    await user.click(button("Outra pessoa"));
    await user.click(button("Adicionar Jandira Teles"));

    const { payload } = await reopenEditAndType(user, page, "312,23");

    expect(payload.shares).toEqual([7_806, 7_806, 7_806, 7_805]);
    expect(payload.payers).toEqual([
      { participantIndex: 0, amountCents: 10_313 },
      { participantIndex: 1, amountCents: 20_910 },
    ]);
  });

  it("gives equal amounts typed by hand the same cents again", async () => {
    recordedMoqueca({ shares: [20_185, 20_184, 20_184], paid: [0, 60_553, 0], method: "fixed" });
    const user = userEvent.setup();
    const page = render(<NewBillPage />);
    await user.click(await openAnswer("Moqueca"));
    await user.clear(textbox("Valor total"));

    const { payload } = await reopenEditAndType(user, page, "1816,59");

    expect(payload.shares).toEqual([60_553, 60_553, 60_553]);
  });

  it("does not charge somebody who was left out while there was no total", async () => {
    recordedMoqueca({ shares: [20_185, 20_184, 20_184], paid: [0, 60_553, 0], method: "equal" });
    const user = userEvent.setup();
    const page = render(<NewBillPage />);
    await user.click(await openAnswer("Moqueca"));
    await user.clear(textbox("Valor total"));
    await user.click(button(/^Divide/));
    await user.click(tile("Quem consumiu", "Ubirajara"));

    const { payload } = await reopenEditAndType(user, page, "312,23");

    expect(payload.participants).toEqual([
      { kind: "user", userId: "user-1" },
      { kind: "user", userId: "user-2" },
    ]);
    expect(payload.shares).toEqual([15_612, 15_611]);
    expect(payload.payers).toEqual([{ participantIndex: 1, amountCents: 31_223 }]);
  });
});

describe("a draft opened again somewhere else", () => {
  it("can be saved in the group it was opened from, with a guest", async () => {
    const user = userEvent.setup();
    const page = render(<NewBillPage />);
    await user.type(await screen.findByRole("textbox", { name: "Nome da conta" }), "Mudança");
    await user.type(textbox("Valor total"), "312,23");
    await user.click(button("OK"));
    expect(screen.getByRole("heading", { name: "Com quem?" })).toBeInTheDocument();
    mocks.search = new URLSearchParams("groupId=g2");
    await leaveAndReload(user, page);

    await user.click(await screen.findByRole("button", { name: "Continuar" }));
    await user.click(await openAnswer("Mudança"));
    await user.click(button("OK"));
    await user.click(button("Novo convidado"));
    await user.type(textbox("Novo convidado"), "Mari");
    await user.click(button("Adicionar"));
    await user.click(button("Continuar só com Mari"));
    await user.click(button("Salvar conta"));

    await waitFor(() => expect(mocks.createExpense).toHaveBeenCalledTimes(1));
    const { groupId, payload } = mocks.createExpense.mock.calls[0][0];
    expect(groupId).toBe("g2");
    expect(payload.shares).toEqual([15_612, 15_611]);
    expect(payload.payers).toEqual([{ participantIndex: 0, amountCents: 31_223 }]);
  });

  it("asks nothing about a bill for one person whose amount was typed and erased", async () => {
    mocks.search = new URLSearchParams("dm=user-2&groupId=dm1&type=single_amount");
    const user = userEvent.setup();
    render(<NewBillPage />);
    const amount = await screen.findByRole("textbox", { name: "Valor total" });
    await user.type(amount, "5");
    await user.clear(amount);
    await user.click(button("Fechar"));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(mocks.router.push).toHaveBeenCalledWith("/app/conversations/user-2");
  });
});
