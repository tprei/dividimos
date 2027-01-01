import { render, screen, waitFor, type RenderResult } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setDraftOwner } from "@/expenses/application/draft-owner";
import { useDraftStore } from "@/expenses/application/draft-store";
import "@/expenses/ui/wizard/type-step";
import { useAppStore } from "@/store/app-store";
import { makeExpenseDetail, makeUserParticipant } from "@/test/fixtures";
import { me, namedMember, readyReads, snapshot } from "@/test/store-fixtures";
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
const quiteria = namedMember("user-2", "accepted", "Quitéria Brandão");
const osvaldo = namedMember("user-3", "accepted", "Osvaldo Pires");
const lindalva = namedMember("user-4", "accepted", "Lindalva Rocha");

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const totalField = () => screen.getByRole("textbox", { name: "Valor total" });
const openHead = () => screen.findByRole("button", { name: /^Mudar Rodízio de sexta,/ });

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
      g1: snapshot("g1", { group: { ...snapshot("g1").group, name: "Firma" }, members: [alice, quiteria, osvaldo] }),
      g2: snapshot("g2", { group: { ...snapshot("g2").group, name: "Vizinhos" }, members: [alice, lindalva] }),
    },
    groupOrder: ["g1", "g2"],
    ledgerRead: readyReads("g1", "g2"),
  });
  setDraftOwner(me.id);
});

async function answerWhat(user: UserEvent, total: string) {
  await user.type(await screen.findByRole("textbox", { name: "Nome da conta" }), "Rodízio de sexta");
  await user.type(totalField(), total);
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

function recordedRodizio() {
  const people = [alice.user, quiteria.user, osvaldo.user];
  const shares = [4509, 4509, 4508];
  const detail = makeExpenseDetail({
    expense: { id: "exp-1", groupId: "g1", creatorId: me.id, currentVersionNo: 1, lastRecordedVersionNo: 1 },
    current: {
      versionNo: 1,
      title: "Rodízio de sexta",
      expenseType: "single_amount",
      totalCents: 13_526,
      serviceFeeBasisPoints: 0,
      payload: {
        items: [],
        itemAssignments: null,
        participants: people.map((person) => ({ kind: "user", userId: person.id })),
        shares,
        payers: [{ participantIndex: 0, amountCents: 13_526 }],
        splitMethod: "equal",
      },
    },
    participants: people.map((person, index) =>
      makeUserParticipant(index, shares[index], index === 0 ? 13_526 : 0, { ...person, avatarUrl: null }),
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

async function correctTotal(user: UserEvent) {
  expect(totalField()).toHaveValue("1,352.68");
  expect(screen.getByRole("alert")).toHaveTextContent("Escreva assim: 10,50.");
  await user.clear(totalField());
  await user.type(totalField(), "1.352,68");
  await user.click(button("OK"));
}

async function savedNew(user: UserEvent) {
  await user.click(button("Salvar conta"));
  await waitFor(() => expect(mocks.createExpense).toHaveBeenCalledTimes(1));
  return mocks.createExpense.mock.calls[0][0];
}

describe("a total that cannot be read", () => {
  it("is not recorded as what was read halfway through typing once the bill moves to another group", async () => {
    const user = userEvent.setup();
    render(<NewBillPage />);
    await answerWhat(user, "135,26");
    await user.click(button("OK"));
    await user.click(button("Firma"));
    await user.click(await openHead());
    await user.clear(totalField());
    await user.type(totalField(), "1,352.68");
    expect(button("Salvar conta")).toBeDisabled();

    await user.click(button(/^Com Firma/));
    await user.click(button(/Trocar$/));
    await user.click(button("Vizinhos"));
    const save = screen.queryByRole("button", { name: "Salvar conta" });
    if (save) await user.click(save);
    expect(mocks.createExpense.mock.calls.map(([sent]) => sent.header.totalCents)).toEqual([]);

    await correctTotal(user);
    const { groupId, header, payload } = await savedNew(user);

    expect(groupId).toBe("g2");
    expect(header.totalCents).toBe(135_268);
    expect(payload.shares).toEqual([67_634, 67_634]);
  });

  it("still waits to be corrected after a new bill is left and opened again", async () => {
    const user = userEvent.setup();
    const page = render(<NewBillPage />);
    await answerWhat(user, "1,352.68");
    expect(button("OK")).toBeDisabled();
    await leaveAndReload(user, page);
    await user.click(await screen.findByRole("button", { name: "Continuar" }));

    await correctTotal(user);
    await user.click(button("Firma"));
    const { header, payload } = await savedNew(user);

    expect(header.totalCents).toBe(135_268);
    expect(payload.shares).toEqual([45_090, 45_089, 45_089]);
  });

  it("comes back in a reopened draft when no part of it was ever an amount", async () => {
    const user = userEvent.setup();
    const page = render(<NewBillPage />);
    await user.type(await screen.findByRole("textbox", { name: "Nome da conta" }), "Rodízio de sexta");
    await user.click(totalField());
    await user.paste("1,352.68");
    await leaveAndReload(user, page);
    expect(totalField()).toHaveValue("");
    await user.click(await screen.findByRole("button", { name: "Continuar" }));

    await correctTotal(user);
    await user.click(button("Vizinhos"));
    const { header, payload } = await savedNew(user);

    expect(header.totalCents).toBe(135_268);
    expect(payload.shares).toEqual([67_634, 67_634]);
  });

  it("typed over a draft gives way to the total of that draft", async () => {
    const user = userEvent.setup();
    const page = render(<NewBillPage />);
    await answerWhat(user, "135,26");
    await leaveAndReload(user, page);
    await screen.findByRole("button", { name: "Continuar" });
    await user.type(totalField(), "135,267");
    expect(screen.getByRole("alert")).toHaveTextContent("Escreva assim: 10,50.");
    await user.click(button("Continuar"));
    await user.click(button("Vizinhos"));
    const { header, payload } = await savedNew(user);

    expect(header.totalCents).toBe(13_526);
    expect(payload.shares).toEqual([6_763, 6_763]);
  });

  it("still waits to be corrected after an edit is left and opened again", async () => {
    recordedRodizio();
    const user = userEvent.setup();
    const page = render(<NewBillPage />);
    await user.click(await openHead());
    await user.clear(totalField());
    await user.type(totalField(), "1,352.68");
    await leaveAndReload(user, page);
    await user.click(await screen.findByRole("button", { name: "Manter rascunho" }));
    const head = await openHead();
    await user.click(button("Salvar alterações"));
    expect(mocks.editExpense.mock.calls.map(([sent]) => sent.header.totalCents)).toEqual([]);

    await user.click(head);
    await correctTotal(user);
    await user.click(button("Salvar alterações"));
    await waitFor(() => expect(mocks.editExpense).toHaveBeenCalledTimes(1));
    const { header, payload } = mocks.editExpense.mock.calls[0][0];

    expect(header.totalCents).toBe(135_268);
    expect(payload.shares).toEqual([45_090, 45_089, 45_089]);
    expect(payload.payers).toEqual([{ participantIndex: 0, amountCents: 135_268 }]);
  });

  it("is kept in an edit even when all that could be read is the recorded total", async () => {
    recordedRodizio();
    const user = userEvent.setup();
    const page = render(<NewBillPage />);
    await user.click(await openHead());
    await user.clear(totalField());
    await user.type(totalField(), "135,267");
    await leaveAndReload(user, page);
    await user.click(await screen.findByRole("button", { name: "Manter rascunho" }));
    const head = await openHead();

    expect(button("Salvar alterações")).toBeDisabled();
    await user.click(head);
    expect(totalField()).toHaveValue("135,267");
  });

  it("comes back as it was typed when the bill turns into items and back", async () => {
    const user = userEvent.setup();
    render(<NewBillPage />);
    await answerWhat(user, "1,352.68");
    await user.click(button("Por item"));
    await user.click(button("Só o total"));

    await correctTotal(user);
    await user.click(button("Vizinhos"));
    const { header, payload } = await savedNew(user);

    expect(header.totalCents).toBe(135_268);
    expect(payload.shares).toEqual([67_634, 67_634]);
  });

  it("gives way to the total of the items when they become one amount", async () => {
    const user = userEvent.setup();
    render(<NewBillPage />);
    await answerWhat(user, "1,352.68");
    await user.click(button("Por item"));
    await user.type(screen.getByRole("textbox", { name: "Nome do item novo" }), "Rodízio");
    await user.type(screen.getByRole("textbox", { name: "Preço unitário" }), "67,68");
    await user.click(button("Adicionar"));
    await user.click(button("Só o total"));
    await user.click(await screen.findByRole("button", { name: "Trocar" }));

    expect(totalField()).toHaveValue("74,45");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(button("OK")).toBeEnabled();
  });
});
