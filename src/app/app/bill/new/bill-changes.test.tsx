import { act, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setDraftOwner } from "@/expenses/application/draft-owner";
import { useDraftStore } from "@/expenses/application/draft-store";
import { useItemizedInputs } from "@/expenses/ui/wizard/use-itemized-inputs";
import "@/expenses/ui/wizard/type-step";
import { inviteMember } from "@/groups/application/invite-member";
import type { DivisionMethod, ExpenseType, ExpenseVersion, ParticipantRef } from "@/ledger/domain/expense-record";
import { useAppStore } from "@/store/app-store";
import { makeExpenseDetail, makeGuestParticipant, makeUserParticipant } from "@/test/fixtures";
import { me, namedMember, snapshot } from "@/test/store-fixtures";
import NewBillPage from "./page";

const mocks = vi.hoisted(() => ({
  search: new URLSearchParams(),
  router: { push: vi.fn(), replace: vi.fn() },
  createExpense: vi.fn(),
  createExpenseWithGroup: vi.fn(),
  editExpense: vi.fn(),
  loadExpense: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => mocks.router,
  useSearchParams: () => mocks.search,
}));
vi.mock("@/expenses/application/load-expenses", () => ({ loadExpense: mocks.loadExpense }));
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

function setGroup(members = [alice, bob, carla], formerMembers = [] as (typeof carla.user)[]) {
  useAppStore.setState({
    groups: {
      g1: snapshot("g1", { group: { ...snapshot("g1").group, name: "Viagem" }, members, formerMembers }),
    },
    groupOrder: ["g1"],
  });
}

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const textbox = (name: string) => screen.getByRole("textbox", { name });
const tile = (grid: string, name: string) =>
  within(screen.getByRole("list", { name: grid })).getByRole("button", { name });

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mocks.search = new URLSearchParams();
  mocks.createExpense.mockResolvedValue({ groupId: "g1", ledgerVersion: 1, eventId: 1, expenseId: "exp-1" });
  mocks.createExpenseWithGroup.mockResolvedValue({ groupId: "g2", ledgerVersion: 1, eventId: 1, expenseId: "exp-2" });
  mocks.editExpense.mockResolvedValue({ groupId: "g1", ledgerVersion: 2, eventId: 2, expenseId: "exp-1" });
  mocks.loadExpense.mockResolvedValue(undefined);
  useDraftStore.getState().reset();
  useAppStore.getState().reset();
  useAppStore.setState({ me, bootstrapStatus: "ready" });
  setGroup();
  setDraftOwner(me.id);
});

function savedDraft(expenseType: ExpenseType, title: string, groupId?: string) {
  const draft = useDraftStore.getState();
  draft.setCurrentUser(me);
  draft.createExpense(title, expenseType, undefined, groupId);
}

function recorded(input: {
  totalCents: number;
  shares: number[];
  paid: number[];
  method: DivisionMethod;
  people?: (typeof carla.user)[];
  id?: string;
  versionNo?: number;
}) {
  const { id = "exp-1", versionNo = 1 } = input;
  const people = input.people ?? [alice.user, bob.user, carla.user].slice(0, input.shares.length);
  const detail = makeExpenseDetail({
    expense: { id, groupId: "g1", creatorId: me.id, currentVersionNo: versionNo, lastRecordedVersionNo: versionNo },
    current: {
      versionNo,
      title: "Churrasco",
      expenseType: "single_amount",
      totalCents: input.totalCents,
      serviceFeeBasisPoints: 0,
      payload: {
        items: [],
        itemAssignments: null,
        participants: people.map((person) => ({ kind: "user", userId: person.id })),
        shares: input.shares,
        payers: input.paid.flatMap((amountCents, participantIndex) =>
          amountCents > 0 ? [{ participantIndex, amountCents }] : [],
        ),
        splitMethod: input.method,
      },
    },
    participants: people.map((person, index) =>
      makeUserParticipant(index, input.shares[index], input.paid[index], { ...person, avatarUrl: null }),
    ),
  });
  useAppStore.setState({
    expenseDetails: { [id]: detail },
    expenseHealth: {
      [id]: {
        invalidLatest: false,
        unsupported: false,
        contentInconsistent: false,
        chainValid: true,
        lastRecordedVersionNo: versionNo,
      },
    },
  });
  mocks.search = new URLSearchParams(`edit=${id}`);
}

async function rename(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: /^Mudar Churrasco,/ }));
  await user.type(textbox("Nome da conta"), " 2");
  await user.click(button("OK"));
}

async function savedEdit(user: ReturnType<typeof userEvent.setup>) {
  await user.click(button("Salvar alterações"));
  await waitFor(() => expect(mocks.editExpense).toHaveBeenCalledTimes(1));
  return mocks.editExpense.mock.calls[0][0];
}

async function savedNew(user: ReturnType<typeof userEvent.setup>) {
  await user.click(button("Salvar conta"));
  await waitFor(() => expect(mocks.createExpense).toHaveBeenCalledTimes(1));
  return mocks.createExpense.mock.calls[0][0];
}

describe("who is in a bill", () => {
  it("keeps who creates it, with nothing to pay, when they neither ate nor paid", async () => {
    const user = userEvent.setup();
    render(<NewBillPage />);
    await user.type(await screen.findByRole("textbox", { name: "Nome da conta" }), "Churrasco");
    await user.type(textbox("Valor total"), "90");
    await user.click(button("OK"));
    await user.click(button("Viagem"));
    await user.click(button(/^Pagou Você/));
    await user.click(tile("Quem pagou", "Bob"));
    await user.click(button(/^Divide/));
    await user.click(tile("Quem consumiu", "Você"));

    const { payload } = await savedNew(user);

    expect(payload.participants[0]).toEqual({ kind: "user", userId: "user-1" });
    expect(payload.shares).toEqual([0, 4500, 4500]);
  });

  it("invites nobody who was already in the bill being edited", async () => {
    setGroup([alice, bob], [carla.user]);
    recorded({ totalCents: 9000, shares: [3000, 3000, 3000], paid: [9000, 0, 0], method: "equal" });
    const user = userEvent.setup();
    render(<NewBillPage />);
    await rename(user);
    expect(screen.queryByText(/receber um convite/)).not.toBeInTheDocument();

    await savedEdit(user);

    expect(inviteMember).not.toHaveBeenCalled();
  });

  function itemizedWithCouvert() {
    savedDraft("itemized", "Boteco");
    const draft = useDraftStore.getState();
    draft.replacePeople("g1", [me, bob.user, carla.user]);
    draft.addItem({ description: "Pizza", quantity: 1000, unitPriceCents: 4000, totalPriceCents: 4000 });
    draft.updateExpense({ serviceFeeBasisPoints: 0, fixedFees: 3000 });
    mocks.search = new URLSearchParams("resume=1");
  }

  it("can leave a member of the group out of a bill by items", async () => {
    itemizedWithCouvert();
    const user = userEvent.setup();
    render(<NewBillPage />);
    await screen.findByRole("list", { name: "Quem participou" });
    await user.click(tile("Quem participou", "Carla"));
    expect(tile("Quem participou", "Carla")).toHaveAccessibleDescription("fora");
    await user.click(button("Tudo igual pra todos"));

    const { groupId, payload } = await savedNew(user);

    expect(groupId).toBe("g1");
    expect(payload.participants).toEqual([
      { kind: "user", userId: "user-1" },
      { kind: "user", userId: "user-2" },
    ]);
    expect(payload.shares).toEqual([3500, 3500]);
  });

  it("charges no fixed fee to who has no item", async () => {
    itemizedWithCouvert();
    const [pizza] = useDraftStore.getState().items;
    useDraftStore.getState().assignItemsEqually([pizza.id], [me.id, "user-2"]);
    const user = userEvent.setup();
    render(<NewBillPage />);
    await screen.findByRole("button", { name: "Salvar conta" });

    const { payload } = await savedNew(user);

    expect(payload.shares).toEqual([3500, 3500]);
  });

  it("says why a bill can't be saved when its items cost less than the discount", async () => {
    itemizedWithCouvert();
    const draft = useDraftStore.getState();
    draft.updateExpense({ discountCents: 5000 });
    draft.assignItemsEqually([useDraftStore.getState().items[0].id], [me.id, "user-2"]);
    render(<NewBillPage />);

    expect(await screen.findByText("O desconto é maior que a soma dos itens.")).toBeInTheDocument();
    expect(button("Salvar conta")).toBeDisabled();
  });

  it("saves a bill by items with a fixed fee when whoever paid has no item", async () => {
    itemizedWithCouvert();
    const [pizza] = useDraftStore.getState().items;
    useDraftStore.getState().assignItemsEqually([pizza.id], ["user-2", "user-3"]);
    const user = userEvent.setup();
    render(<NewBillPage />);
    await screen.findByRole("button", { name: "Salvar conta" });

    const { payload } = await savedNew(user);

    expect(payload.shares).toEqual([0, 3500, 3500]);
    expect(payload.payers).toEqual([{ participantIndex: 0, amountCents: 7000 }]);
  });

  it("stays in the group when a member's face is tapped on a bill by items", async () => {
    itemizedWithCouvert();
    const user = userEvent.setup();
    render(<NewBillPage />);
    await user.click(await screen.findByRole("button", { name: /^Com Viagem/ }));
    await user.click(tile("Pessoas", "Carla"));

    expect(useDraftStore.getState().expense?.groupId).toBe("g1");
    expect(useDraftStore.getState().participants.map((person) => person.id)).toEqual(["user-1", "user-2"]);
  });

  it("saves a draft left with group creation switched off by the live version", async () => {
    savedDraft("single_amount", "Uber");
    useDraftStore.getState().updateExpense({ totalAmountInput: 3000 });
    useDraftStore.getState().addParticipant(bob.user);
    useDraftStore.getState().addParticipant(carla.user);
    const key = useDraftStore.persist.getOptions().name ?? "";
    const stored = JSON.parse(localStorage.getItem(key) ?? "{}");
    stored.state.createGroupEnabled = false;
    localStorage.setItem(key, JSON.stringify(stored));
    await useDraftStore.persist.rehydrate();
    mocks.search = new URLSearchParams("resume=1");
    const user = userEvent.setup();
    render(<NewBillPage />);

    await user.click(await screen.findByRole("button", { name: "Salvar conta" }));

    await waitFor(() => expect(mocks.createExpenseWithGroup).toHaveBeenCalledTimes(1));
  });

  it("does not send a draft to a group the person no longer has", async () => {
    savedDraft("single_amount", "Uber", "g-gone");
    useDraftStore.getState().updateExpense({ totalAmountInput: 3000 });
    useDraftStore.getState().addParticipant(bob.user);
    useDraftStore.getState().addParticipant(carla.user);
    mocks.search = new URLSearchParams("resume=1");
    const user = userEvent.setup();
    render(<NewBillPage />);

    await user.click(await screen.findByRole("button", { name: "Salvar conta" }));

    await waitFor(() => expect(mocks.createExpenseWithGroup).toHaveBeenCalledTimes(1));
    expect(mocks.createExpense).not.toHaveBeenCalled();
  });
});

describe("a receipt handed out item by item", () => {
  const RECEIPT: readonly [name: string, units: number, unitPriceCents: number][] = [
    ["Casquinha de siri", 3, 2819],
    ["Vinagrete", 3, 9579],
    ["Chopp", 1, 3965],
    ["Suco de cajá", 1, 6949],
    ["Pudim", 1, 9690],
    ["Lula à dorê", 2, 9855],
    ["Arroz de coco", 1, 3219],
    ["Cachaça", 1, 6270],
    ["Café", 1, 8940],
    ["Salada", 1, 4055],
    ["Guaraná", 2, 1579],
    ["Moqueca", 1, 4069],
    ["Pirão", 1, 5359],
    ["Pastel de queijo", 1, 3230],
    ["Cocada", 1, 6369],
    ["Água de coco", 3, 1195],
    ["Sacola", 3, 2139],
    ["Bobó de camarão", 1, 4385],
    ["Caipirinha", 2, 8130],
    ["Farofa", 1, 5819],
  ];

  it("shows a person the service fee of their own items while the others wait for an owner", async () => {
    const celeste = namedMember("user-2", "accepted", "Celeste Braga");
    const taina = namedMember("user-3", "accepted", "Tainá Couto");
    setGroup([alice, celeste, taina]);
    savedDraft("itemized", "Barraca da Iolanda");
    const draft = useDraftStore.getState();
    draft.replacePeople("g1", [me, celeste.user, taina.user]);
    for (const [description, units, unitPriceCents] of RECEIPT) {
      draft.addItem({ description, quantity: units * 1000, unitPriceCents, totalPriceCents: units * unitPriceCents });
    }
    draft.updateExpense({ serviceFeeBasisPoints: 1300 });
    mocks.search = new URLSearchParams("resume=1");
    const user = userEvent.setup();
    render(<NewBillPage />);
    await screen.findByRole("list", { name: "Quem participou" });

    const consumers = within(screen.getByRole("group", { name: "Quem consumiu Casquinha de siri" }));
    await user.click(consumers.getByRole("button", { name: "Celeste" }));

    expect(tile("Quem participou", "Celeste")).toHaveAccessibleDescription("R$\u00a095,56");
    expect(tile("Quem participou", "Tainá")).toHaveAccessibleDescription("R$\u00a00,00");

    await user.click(screen.getByRole("checkbox", { name: "Selecionar todos" }));
    await user.click(screen.getByRole("checkbox", { name: "Selecionar Casquinha de siri" }));
    const sharedBy = within(screen.getByRole("group", { name: "Dividir itens selecionados entre" }));
    await user.click(sharedBy.getByRole("button", { name: /Tainá/ }));
    await user.click(button("Dividir 19 itens igualmente"));

    expect(tile("Quem participou", "Celeste")).toHaveAccessibleDescription("R$\u00a095,56");
    const { header, payload } = await savedNew(user);
    expect(header.totalCents).toBe(179267);
    expect(payload.shares).toEqual([0, 9556, 169711]);
  });

  it("is saved when a one-cent item is divided between more people than it has cents", async () => {
    setGroup();
    savedDraft("itemized", "Lanchonete da Praia");
    const draft = useDraftStore.getState();
    draft.replacePeople("g1", [me, bob.user, carla.user]);
    draft.addItem({ description: "Combo família", quantity: 1000, unitPriceCents: 9000, totalPriceCents: 9000 });
    draft.addItem({ description: "Brinde", quantity: 1000, unitPriceCents: 1, totalPriceCents: 1 });
    mocks.search = new URLSearchParams("resume=1");
    const user = userEvent.setup();
    render(<NewBillPage />);
    await user.click(await screen.findByRole("button", { name: "Tudo igual pra todos" }));

    expect(tile("Quem participou", "Bob")).toHaveAccessibleDescription("R$\u00a033,00");
    const { header, payload } = await savedNew(user);

    expect(header.totalCents).toBe(9901);
    expect(payload.shares).toEqual([3301, 3300, 3300]);
    expect(payload.itemAssignments).toEqual([
      { itemIndex: 0, participantIndex: 0, amountCents: 3000 },
      { itemIndex: 0, participantIndex: 1, amountCents: 3000 },
      { itemIndex: 0, participantIndex: 2, amountCents: 3000 },
      { itemIndex: 1, participantIndex: 0, amountCents: 1 },
    ]);
  });

  it("leaves out and does not invite somebody who got no cent of the only item they share", async () => {
    setGroup([alice, bob]);
    savedDraft("itemized", "Lanchonete da Praia", "g1");
    const draft = useDraftStore.getState();
    draft.addParticipant(bob.user);
    draft.addParticipant(carla.user);
    draft.addItem({ description: "Combo família", quantity: 1000, unitPriceCents: 9000, totalPriceCents: 9000 });
    draft.addItem({ description: "Brinde", quantity: 1000, unitPriceCents: 1, totalPriceCents: 1 });
    const [combo, freebie] = useDraftStore.getState().items;
    draft.assignItemsEqually([combo.id], [me.id, "user-2"]);
    draft.assignItemsEqually([freebie.id], [me.id, "user-2", "user-3"]);
    mocks.search = new URLSearchParams("resume=1");
    const user = userEvent.setup();
    render(<NewBillPage />);
    await screen.findByRole("button", { name: "Salvar conta" });

    const { payload } = await savedNew(user);

    expect(inviteMember).not.toHaveBeenCalled();
    expect(payload.participants).toEqual([
      { kind: "user", userId: "user-1" },
      { kind: "user", userId: "user-2" },
    ]);
    expect(payload.shares).toEqual([4951, 4950]);
  });
});

describe("a guest whose part was claimed", () => {
  const claimedByCarla = { id: "guest-ceci", displayName: "Ceci", expenseId: "exp-1", claimedBy: "user-3" };
  const participants: ParticipantRef[] = [
    { kind: "user", userId: me.id },
    { kind: "user", userId: "user-2" },
    { kind: "guest", guestId: "guest-ceci", displayName: "Ceci" },
  ];

  function recordedWithGuest(current: Partial<ExpenseVersion>, shares: number[], claimedBy: string | null) {
    recorded({ totalCents: 1, shares: [1], paid: [1], method: "equal" });
    const totalCents = shares.reduce((sum, cents) => sum + cents, 0);
    const detail = makeExpenseDetail({
      expense: { id: "exp-1", groupId: "g1", creatorId: me.id },
      current: { title: "Churrasco", totalCents, serviceFeeBasisPoints: 0, ...current },
      participants: [
        makeUserParticipant(0, shares[0], totalCents, { ...alice.user, avatarUrl: null }),
        makeUserParticipant(1, shares[1], 0, { ...bob.user, avatarUrl: null }),
        {
          participantIndex: 2,
          kind: "guest",
          shareCents: shares[2],
          paidCents: 0,
          user: claimedBy === null ? null : carla.user,
          guest: { id: "guest-ceci", displayName: "Ceci", claimedBy, claimLinkGeneration: 1 },
        },
      ],
    });
    useAppStore.setState({ expenseDetails: { "exp-1": detail } });
  }

  function claim() {
    const group = useAppStore.getState().groups.g1;
    useAppStore.setState({
      groups: { g1: { ...group, members: [alice, bob, carla], formerGuests: [claimedByCarla] } },
    });
  }

  function byItems(claimedBy: string | null) {
    recordedWithGuest(
      {
        expenseType: "itemized",
        payload: {
          items: [{ description: "Pizza", quantityMilliunits: 1000, unitPriceCents: 9000, totalPriceCents: 9000 }],
          itemAssignments: [0, 1, 2].map((participantIndex) => ({ itemIndex: 0, participantIndex, amountCents: 3000 })),
          participants,
          shares: [3000, 3000, 3000],
          payers: [{ participantIndex: 0, amountCents: 9000 }],
        },
      },
      [3000, 3000, 3000],
      claimedBy,
    );
  }

  const inBill = () =>
    within(screen.getByRole("list", { name: "Quem participou" }))
      .getAllByRole("button")
      .map((face) => face.textContent);

  it("is one person in the edit, taken out and put back as the member", async () => {
    byItems("user-3");
    claim();
    const user = userEvent.setup();
    render(<NewBillPage />);
    await user.click(await screen.findByRole("button", { name: /^Divide/ }));
    expect(inBill()).toEqual([expect.stringMatching(/Bob.*30,00$/), expect.stringMatching(/Carla.*30,00$/)]);
    expect(screen.queryByText(/^mais /)).not.toBeInTheDocument();

    await user.click(tile("Quem participou", "Carla"));
    expect(inBill()).toEqual([expect.stringMatching(/Bob/), expect.stringMatching(/Carla.*fora$/)]);
    await user.click(tile("Quem participou", "Carla"));
    await user.click(button("Tudo igual pra todos"));
    const { payload } = await savedEdit(user);

    expect(payload.participants).toEqual([
      { kind: "user", userId: "user-1" },
      { kind: "user", userId: "user-2" },
      { kind: "user", userId: "user-3" },
    ]);
    expect(payload.shares).toEqual([3000, 3000, 3000]);
  });

  it("does not turn into two people when the claim arrives during the edit", async () => {
    setGroup([alice, bob]);
    byItems(null);
    const user = userEvent.setup();
    render(<NewBillPage />);
    await user.click(await screen.findByRole("button", { name: /^Divide/ }));
    expect(inBill()).toEqual([expect.stringMatching(/Bob/), expect.stringMatching(/Ceci.*30,00$/)]);

    act(claim);
    expect(inBill()).toEqual([expect.stringMatching(/Bob/), expect.stringMatching(/Carla.*30,00$/)]);
    const { payload } = await savedEdit(user);

    expect(payload.participants).toEqual(participants);
    expect(payload.shares).toEqual([3000, 3000, 3000]);
  });

  it("gives the member the guest's exact part when they are added by name", async () => {
    recordedWithGuest(
      {
        expenseType: "single_amount",
        payload: {
          items: [],
          itemAssignments: null,
          participants,
          shares: [5000, 2500, 1500],
          payers: [{ participantIndex: 0, amountCents: 9000 }],
          splitMethod: "fixed",
        },
      },
      [5000, 2500, 1500],
      "user-3",
    );
    claim();
    const user = userEvent.setup();
    render(<NewBillPage />);
    await user.click(await screen.findByRole("button", { name: /^Divide/ }));
    await user.click(button("Outra pessoa"));
    await user.click(button("Adicionar Carla Dias"));
    await user.click(button(/^Pagou Você/));
    await user.click(tile("Quem pagou", "Carla"));

    const { payload } = await savedEdit(user);

    expect(payload.participants).toEqual([
      { kind: "user", userId: "user-1" },
      { kind: "user", userId: "user-2" },
      { kind: "user", userId: "user-3" },
    ]);
    expect(payload.shares).toEqual([5000, 2500, 1500]);
    expect(payload.payers).toEqual([{ participantIndex: 2, amountCents: 9000 }]);
  });

  it("hands over the fee part of a guest who had no item", async () => {
    recordedWithGuest(
      {
        expenseType: "itemized",
        fixedFeeCents: 3000,
        payload: {
          items: [{ description: "Pizza", quantityMilliunits: 1000, unitPriceCents: 4000, totalPriceCents: 4000 }],
          itemAssignments: [0, 1].map((participantIndex) => ({ itemIndex: 0, participantIndex, amountCents: 2000 })),
          participants,
          shares: [3000, 3000, 1000],
          payers: [{ participantIndex: 0, amountCents: 7000 }],
        },
      },
      [3000, 3000, 1000],
      "user-3",
    );
    claim();
    const user = userEvent.setup();
    render(<NewBillPage />);
    await user.click(await screen.findByRole("button", { name: "Outra pessoa" }));
    await user.click(button("Adicionar Carla Dias"));

    const { payload } = await savedEdit(user);

    expect(payload.participants).toEqual([
      { kind: "user", userId: "user-1" },
      { kind: "user", userId: "user-2" },
      { kind: "user", userId: "user-3" },
    ]);
    expect(payload.shares).toEqual([3000, 3000, 1000]);
  });

  const inThirds = (splitMethod: DivisionMethod): Partial<ExpenseVersion> => ({
    expenseType: "single_amount",
    payload: {
      items: [],
      itemAssignments: null,
      participants,
      shares: [3000, 3000, 3000],
      payers: [{ participantIndex: 0, amountCents: 9000 }],
      splitMethod,
    },
  });

  it("brings the member back into the division when the guest had been left out", async () => {
    recordedWithGuest(inThirds("equal"), [3000, 3000, 3000], "user-3");
    claim();
    const user = userEvent.setup();
    render(<NewBillPage />);
    await user.click(await screen.findByRole("button", { name: /^Divide/ }));
    await user.click(tile("Quem consumiu", "Carla"));
    await user.click(button(/Adicionar pessoa|Outra pessoa/));
    await user.click(button("Adicionar Carla Dias"));

    const { payload } = await savedEdit(user);

    expect(payload.participants).toEqual([
      { kind: "user", userId: "user-1" },
      { kind: "user", userId: "user-2" },
      { kind: "user", userId: "user-3" },
    ]);
    expect(payload.shares).toEqual([3000, 3000, 3000]);
  });

  it("is the member's own part when they open the edit themselves", async () => {
    recordedWithGuest(inThirds("fixed"), [3000, 3000, 3000], "user-3");
    claim();
    useAppStore.setState({ me: { ...me, ...carla.user } });
    setDraftOwner("user-3");
    const user = userEvent.setup();
    render(<NewBillPage />);
    await user.click(await screen.findByRole("button", { name: /^Divide/ }));

    expect(button(/^Divide/)).toHaveTextContent(/sua parte R\$\s30,00/);
    expect(screen.getByText("Você deve").parentElement).toHaveTextContent(/R\$\s30,00/);
    expect(within(screen.getByRole("list", { name: "Quem consumiu" })).getByText("Você")).toBeInTheDocument();
  });
});

describe("money that must not move", () => {
  it("scales what each person was given and paid once the new total is typed", async () => {
    recorded({ totalCents: 10_000, shares: [6000, 4000], paid: [7000, 3000], method: "fixed" });
    const user = userEvent.setup();
    render(<NewBillPage />);
    await user.click(await screen.findByRole("button", { name: /^Mudar Churrasco,/ }));
    await user.tripleClick(textbox("Valor total"));
    await user.keyboard("120");
    await user.click(button("OK"));
    expect(button(/^Pagou/)).toHaveTextContent(/Você R\$\s84,00 e Bob R\$\s36,00/);

    const { payload } = await savedEdit(user);

    expect(payload.shares).toEqual([7200, 4800]);
    expect(payload.payers).toEqual([
      { participantIndex: 0, amountCents: 8400 },
      { participantIndex: 1, amountCents: 3600 },
    ]);
  });

  it("keeps the recorded cents of a percentage bill that is only renamed", async () => {
    recorded({ totalCents: 1234, shares: [864, 247, 123], paid: [1234, 0, 0], method: "percentage" });
    const user = userEvent.setup();
    render(<NewBillPage />);
    await rename(user);

    const { payload } = await savedEdit(user);

    expect(payload.shares).toEqual([864, 247, 123]);
  });

  it.each([
    {
      typed: "typed for everyone",
      totalCents: 3333,
      shares: [1333, 1167, 833],
      percents: ["40", "35", "25"],
      rescaled: [40_000, 35_000, 25_000],
    },
    {
      typed: "typed for one person, with the rest shared evenly",
      totalCents: 5793,
      shares: [1738, 1352, 1352, 1351],
      percents: ["30", "23,34", "23,33", "23,33"],
      rescaled: [30_000, 23_340, 23_330, 23_330],
    },
    {
      typed: "typed with cents of a percent on a small bill",
      totalCents: 80,
      shares: [41, 39],
      percents: ["51,25", "48,75"],
      rescaled: [51_250, 48_750],
    },
  ])("divides a new total by the percentages $typed", async ({ totalCents, shares, percents, rescaled }) => {
    const people = [alice, bob, carla, namedMember("user-4", "accepted", "Dora Nunes")].slice(0, shares.length);
    setGroup(people);
    recorded({
      totalCents,
      shares,
      paid: [totalCents, 0, 0, 0],
      method: "percentage",
      people: people.map((member) => member.user),
    });
    const user = userEvent.setup();
    render(<NewBillPage />);
    await user.click(await screen.findByRole("button", { name: /^Divide/ }));
    expect(screen.getAllByRole("textbox", { name: /^Percentual que/ }).map((box) => box.getAttribute("value"))).toEqual(
      percents,
    );

    await user.click(button(/^Mudar Churrasco,/));
    await user.tripleClick(textbox("Valor total"));
    await user.keyboard("1000");
    await user.click(button("OK"));
    const { payload } = await savedEdit(user);

    expect(payload.shares).toEqual(rescaled);
  });

  it("keeps who consumed an equal bill when someone only paid", async () => {
    recorded({ totalCents: 9000, shares: [0, 4500, 4500], paid: [9000, 0, 0], method: "equal" });
    const user = userEvent.setup();
    render(<NewBillPage />);
    await rename(user);

    const { payload } = await savedEdit(user);

    expect(payload.shares).toEqual([0, 4500, 4500]);
  });

  it("keeps the recorded fee parts of a bill by items that is only renamed", async () => {
    const detail = makeExpenseDetail({
      expense: { id: "exp-1", groupId: "g1", creatorId: me.id },
      current: {
        title: "Churrasco",
        totalCents: 7000,
        serviceFeeBasisPoints: 0,
        fixedFeeCents: 3000,
        payload: {
          items: [{ description: "Pizza", quantityMilliunits: 1000, unitPriceCents: 4000, totalPriceCents: 4000 }],
          itemAssignments: [{ itemIndex: 0, participantIndex: 0, amountCents: 4000 }],
          participants: [
            { kind: "user", userId: me.id },
            { kind: "user", userId: "user-2" },
          ],
          shares: [5500, 1500],
          payers: [{ participantIndex: 0, amountCents: 7000 }],
        },
      },
      participants: [
        makeUserParticipant(0, 5500, 7000, { ...alice.user, avatarUrl: null }),
        makeUserParticipant(1, 1500, 0, { ...bob.user, avatarUrl: null }),
      ],
    });
    recorded({ totalCents: 1, shares: [1], paid: [1], method: "equal" });
    useAppStore.setState({ expenseDetails: { "exp-1": detail } });
    const user = userEvent.setup();
    render(<NewBillPage />);
    await user.click(await screen.findByRole("button", { name: /^Mudar Churrasco,/ }));
    await user.type(textbox("Nome da conta"), " 2");

    await user.click(button("OK"));
    const { payload } = await savedEdit(user);

    expect(payload.shares).toEqual([5500, 1500]);
  });

  it("keeps who paid when items become one total of the same value", async () => {
    savedDraft("itemized", "Pizza", "g1");
    const draft = useDraftStore.getState();
    draft.addParticipant(bob.user);
    draft.updateExpense({ serviceFeeBasisPoints: 0 });
    draft.addItem({ description: "Pizza", quantity: 1000, unitPriceCents: 3000, totalPriceCents: 3000 });
    mocks.search = new URLSearchParams("resume=1");
    const user = userEvent.setup();
    render(<NewBillPage />);
    await user.click(await screen.findByRole("button", { name: /^Mudar Pizza,/ }));
    await user.click(button("Só o total"));
    await user.click(button("Trocar"));
    await user.click(button("OK"));

    expect(useDraftStore.getState().payers).toMatchObject([{ userId: "user-1", amountCents: 3000 }]);
    expect(button("Salvar conta")).toBeEnabled();
  });

  it("forgets an invalid total once the bill is by items", async () => {
    savedDraft("single_amount", "Pizza", "g1");
    useDraftStore.getState().updateExpense({ totalAmountInput: 3000 });
    useDraftStore.getState().addParticipant(bob.user);
    mocks.search = new URLSearchParams("resume=1");
    const user = userEvent.setup();
    render(<NewBillPage />);
    await user.click(await screen.findByRole("button", { name: /^Mudar Pizza,/ }));
    await user.clear(textbox("Valor total"));
    await user.type(textbox("Valor total"), "10,505");
    await user.click(button("Por item"));
    await user.type(textbox("Nome do item novo"), "Pizza");
    await user.type(textbox("Preço unitário"), "30");
    await user.click(button("Adicionar"));

    expect(button("OK")).toBeEnabled();
  });

  it("shows the price an item has now, not the one typed on another screen", () => {
    savedDraft("itemized", "Pizza", "g1");
    useDraftStore
      .getState()
      .addItem({ description: "Pizza", quantity: 1000, unitPriceCents: 3000, totalPriceCents: 3000 });
    const [item] = useDraftStore.getState().items;
    const screens = renderHook(() => {
      const store = useDraftStore();
      return [useItemizedInputs(store), useItemizedInputs(store)];
    });
    act(() => screens.result.current[0].changeAmount(item.id, "40"));
    act(() => screens.result.current[1].changeAmount(item.id, "50"));

    expect(screens.result.current[0].amountInputs[item.id]).toBeUndefined();
    expect(screens.result.current[1].amountInputs[item.id]).toBe("50");
  });
});

describe("an edit opened over what the phone keeps", () => {
  const thirds = { totalCents: 18_645, shares: [6215, 6215, 6215], paid: [18_645, 0, 0], method: "equal" } as const;
  const shown = (total: string) =>
    screen.findByRole("button", { name: new RegExp(`^Mudar Churrasco, .*R\\$\\s${total}$`) });
  const editQuestion = () => screen.findByRole("heading", { name: "Descartar a edição de «Churrasco»?" });

  function record(
    bill: Omit<Parameters<typeof recorded>[0], "shares" | "paid"> & {
      shares: readonly number[];
      paid: readonly number[];
    },
  ) {
    recorded({ ...bill, shares: [...bill.shares], paid: [...bill.paid] });
  }

  async function leave(user: ReturnType<typeof userEvent.setup>, page: ReturnType<typeof render>) {
    await user.click(button("Fechar"));
    await user.click(button("Sair e guardar"));
    page.unmount();
  }

  async function leaveWithNewTotal(user: ReturnType<typeof userEvent.setup>) {
    record(thirds);
    const page = render(<NewBillPage />);
    await user.click(await shown("186,45"));
    await user.tripleClick(textbox("Valor total"));
    await user.keyboard("214,08");
    await user.click(button("OK"));
    await leave(user, page);
  }

  it.each([
    { bill: "the bill is as it was", versionNo: 1 },
    { bill: "somebody else changed the bill", versionNo: 2 },
  ])("goes on with the changes left in it when $bill", async ({ versionNo }) => {
    const user = userEvent.setup();
    await leaveWithNewTotal(user);
    record({ ...thirds, versionNo });
    render(<NewBillPage />);
    await editQuestion();
    await user.click(button("Manter rascunho"));

    expect(await shown("214,08")).toBeInTheDocument();
    const edit = await savedEdit(user);
    expect(edit).toMatchObject({ expenseId: "exp-1", expectedVersionNo: 1 });
    expect(edit.payload.shares).toEqual([7136, 7136, 7136]);
  });

  it("opens the recorded bill once the changes left in it are discarded", async () => {
    const user = userEvent.setup();
    await leaveWithNewTotal(user);
    render(<NewBillPage />);
    await editQuestion();
    await user.click(button("Descartar rascunho"));

    expect(await shown("186,45")).toBeInTheDocument();
    expect(useDraftStore.getState().totalAmountInput).toBe(18_645);
  });

  it.each([
    thirds,
    { totalCents: 1234, shares: [864, 247, 123], paid: [1234, 0, 0], method: "percentage" },
    { totalCents: 9731, shares: [5000, 4731, 0], paid: [4000, 5731, 0], method: "fixed" },
  ] as const)("shows the latest version without asking when a $method bill was left as it was", async (bill) => {
    const user = userEvent.setup();
    record(bill);
    const page = render(<NewBillPage />);
    await screen.findByRole("button", { name: /^Mudar Churrasco,/ });
    await leave(user, page);
    record({ ...thirds, totalCents: 24_000, shares: [8000, 8000, 8000], paid: [24_000, 0, 0], versionNo: 2 });
    render(<NewBillPage />);

    expect(await shown("240,00")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  function recordItems() {
    record(thirds);
    const detail = makeExpenseDetail({
      expense: { id: "exp-1", groupId: "g1", creatorId: me.id },
      current: {
        title: "Churrasco",
        totalCents: 6000,
        serviceFeeBasisPoints: 1000,
        fixedFeeCents: 500,
        payload: {
          items: [
            { description: "Picanha", quantityMilliunits: 1000, unitPriceCents: 4000, totalPriceCents: 4000 },
            { description: "Refri", quantityMilliunits: 1000, unitPriceCents: 1000, totalPriceCents: 1000 },
          ],
          itemAssignments: [
            { itemIndex: 0, participantIndex: 0, amountCents: 4000 },
            { itemIndex: 1, participantIndex: 1, amountCents: 1000 },
          ],
          participants: [
            { kind: "user", userId: me.id },
            { kind: "guest", guestId: "guest-uuid-1", displayName: "Maria" },
          ],
          shares: [4650, 1350],
          payers: [{ participantIndex: 0, amountCents: 6000 }],
        },
      },
      participants: [
        makeUserParticipant(0, 4650, 6000, { ...alice.user, avatarUrl: null }),
        makeGuestParticipant(1, 1350),
      ],
    });
    useAppStore.setState({ expenseDetails: { "exp-1": detail } });
  }

  it("asks nothing about a bill by items with a guest that was left as it was", async () => {
    recordItems();
    const user = userEvent.setup();
    const page = render(<NewBillPage />);
    await shown("60,00");
    await leave(user, page);
    render(<NewBillPage />);

    expect(await shown("60,00")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("asks about an edit left with an item that still has no owner, also when an older app kept it", async () => {
    recordItems();
    const user = userEvent.setup();
    const page = render(<NewBillPage />);
    await shown("60,00");
    act(() => {
      const draft = useDraftStore.getState();
      draft.addItem({ description: "Farofa", quantity: 1000, unitPriceCents: 1370, totalPriceCents: 1370 });
      draft.updateExpense({ recordedContents: undefined });
    });
    await leave(user, page);
    render(<NewBillPage />);
    await editQuestion();
    await user.click(button("Manter rascunho"));

    expect(await screen.findByRole("heading", { name: "Editar conta" })).toBeInTheDocument();
    expect(useDraftStore.getState().items.map(({ description }) => description)).toEqual([
      "Picanha",
      "Refri",
      "Farofa",
    ]);
  });

  it("goes back to the bill with the draft of another one untouched", async () => {
    savedDraft("single_amount", "Gasolina da serra", "g1");
    useDraftStore.getState().updateExpense({ totalAmountInput: 9731 });
    record(thirds);
    const user = userEvent.setup();
    render(<NewBillPage />);
    const question = await screen.findByRole("dialog", { name: "Descartar o rascunho?" });
    expect(question).toHaveTextContent(/você perde o que já preencheu \(R\$\s97,31\)/);
    await user.click(button("Manter rascunho"));

    expect(mocks.router.replace).toHaveBeenCalledExactlyOnceWith("/app/bill/exp-1");
    expect(useDraftStore.getState().expense?.title).toBe("Gasolina da serra");
    expect(useDraftStore.getState().totalAmountInput).toBe(9731);
  });

  it("opens the edit once the draft of another bill is discarded", async () => {
    savedDraft("single_amount", "Gasolina da serra", "g1");
    useDraftStore.getState().updateExpense({ totalAmountInput: 9731 });
    record(thirds);
    const user = userEvent.setup();
    render(<NewBillPage />);
    await screen.findByRole("dialog", { name: "Descartar o rascunho?" });
    await user.click(button("Descartar rascunho"));

    expect(await shown("186,45")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Editar conta" })).toBeInTheDocument();
  });

  it("asks before another bill's edit takes the place of changes left in this one", async () => {
    const user = userEvent.setup();
    await leaveWithNewTotal(user);
    record({ ...thirds, id: "exp-2" });
    render(<NewBillPage />);
    await editQuestion();
    await user.click(button("Manter rascunho"));

    expect(mocks.router.replace).toHaveBeenCalledExactlyOnceWith("/app/bill/exp-2");
    expect(useDraftStore.getState().expense?.id).toBe("exp-1");
    expect(useDraftStore.getState().totalAmountInput).toBe(21_408);
  });

  it("can close a bill that did not load while an edit is still on the phone", async () => {
    record(thirds);
    const user = userEvent.setup();
    const page = render(<NewBillPage />);
    await shown("186,45");
    await leave(user, page);
    mocks.search = new URLSearchParams("edit=exp-2");
    useAppStore.setState({ reads: { "expense:exp-2": { status: "error", code: "network" } } });
    render(<NewBillPage />);
    await screen.findByRole("button", { name: "Tentar novamente" });
    await user.click(button("Fechar"));

    expect(await screen.findByRole("dialog", { name: "Sair desta conta?" })).toBeInTheDocument();
  });
});

describe("a saved draft or a bill that cannot open yet", () => {
  it("shows the new total of the draft left over when a price or the service fee in it changes", async () => {
    savedDraft("itemized", "Boteco", "g1");
    useDraftStore
      .getState()
      .addItem({ description: "Chopp", quantity: 1000, unitPriceCents: 1000, totalPriceCents: 1000 });
    render(<NewBillPage />);
    const banner = await screen.findByRole("status", { name: "Rascunho Boteco" });
    expect(banner).toHaveTextContent(/R\$\s11,00/);

    act(() => {
      const draft = useDraftStore.getState();
      draft.updateItem(draft.items[0].id, { unitPriceCents: 2000, totalPriceCents: 2000 });
    });
    expect(banner).toHaveTextContent(/R\$\s22,00/);

    act(() => useDraftStore.getState().updateExpense({ serviceFeeBasisPoints: 0 }));
    expect(banner).toHaveTextContent(/R\$\s20,00/);
  });

  it("asks before a conversation link takes the draft's place", async () => {
    savedDraft("single_amount", "Aluguel");
    useDraftStore.getState().updateExpense({ totalAmountInput: 9000 });
    mocks.search = new URLSearchParams("dm=user-2&groupId=g1&type=single_amount");
    render(<NewBillPage />);

    expect(await screen.findByRole("heading", { name: "Começar outra conta?" })).toBeInTheDocument();
    expect(useDraftStore.getState().expense?.title).toBe("Aluguel");
    expect(useDraftStore.getState().totalAmountInput).toBe(9000);
  });

  it("opens the edit once a bill waiting to be saved is discarded", async () => {
    savedDraft("single_amount", "Uber", "g1");
    useDraftStore.getState().updateExpense({ totalAmountInput: 3000 });
    useDraftStore.getState().addParticipant(bob.user);
    useDraftStore.getState().setPendingCreate({
      clientId: useDraftStore.getState().draftKey,
      sent: {
        header: {
          occurredOn: "2026-09-01",
          title: "Uber",
          merchantName: null,
          expenseType: "single_amount",
          totalCents: 3000,
          serviceFeeBasisPoints: 0,
          fixedFeeCents: 0,
          discountCents: 0,
          receiptAccessKey: null,
        },
        payload: { items: [], participants: [], shares: [], payers: [], itemAssignments: null, splitMethod: "equal" },
        target: { kind: "existing", groupId: "g1" },
      },
    });
    recorded({ totalCents: 9000, shares: [4500, 4500], paid: [9000, 0], method: "equal" });
    const user = userEvent.setup();
    render(<NewBillPage />);
    await user.click(await screen.findByRole("button", { name: "Descartar" }));
    await user.click(button("Descartar mesmo assim"));

    expect(await screen.findByRole("button", { name: /^Mudar Churrasco,/ })).toBeInTheDocument();
  });

  it("offers a retry when the read ends without a bill that can be trusted", async () => {
    mocks.search = new URLSearchParams("edit=exp-1");
    useAppStore.setState({ reads: { "expense:exp-1": { status: "ready" } } });
    render(<NewBillPage />);

    expect(await screen.findByRole("button", { name: "Tentar novamente" })).toBeInTheDocument();
  });
});
