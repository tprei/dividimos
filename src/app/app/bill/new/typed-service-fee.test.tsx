import { render, screen, waitFor } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setDraftOwner } from "@/expenses/application/draft-owner";
import { useDraftStore } from "@/expenses/application/draft-store";
import "@/expenses/ui/wizard/type-step";
import { useAppStore } from "@/store/app-store";
import { me, namedMember, readyReads, snapshot } from "@/test/store-fixtures";
import NewBillPage from "./page";

const mocks = vi.hoisted(() => ({
  search: new URLSearchParams(),
  router: { push: vi.fn(), replace: vi.fn() },
  createExpense: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => mocks.router,
  useSearchParams: () => mocks.search,
}));
vi.mock("@/expenses/application/save-expense", () => ({
  createExpense: mocks.createExpense,
  editExpense: vi.fn(),
  expenseGroupId: vi.fn(async () => "g1"),
}));
vi.mock("react-hot-toast", () => ({ default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

const jurema = namedMember("user-2", "accepted", "Jurema Prado");

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const textbox = (name: string) => screen.getByRole("textbox", { name });

async function typeFee(user: UserEvent, text: string) {
  await user.clear(textbox("Taxa de serviço (%)"));
  await user.type(textbox("Taxa de serviço (%)"), text);
}

function keepDraft() {
  const draft = useDraftStore.getState();
  draft.setCurrentUser(me);
  draft.createExpense("Barraca da Dalva", "itemized");
  draft.replacePeople("g1", { participants: [me, jurema.user] });
  draft.addItem({ description: "Pirão", quantity: 1000, unitPriceCents: 40900, totalPriceCents: 40900 });
  draft.assignItemsEqually([useDraftStore.getState().items[0].id], [me.id, "user-2"]);
  mocks.search = new URLSearchParams("resume=1");
}

async function openBillLine(user: UserEvent) {
  await user.click(await screen.findByRole("button", { name: /^Mudar Barraca da Dalva,/ }));
}

function expectToWaitForFee() {
  expect(button("Salvar conta")).toBeDisabled();
  expect(screen.getByText("Confira a taxa de serviço.")).toBeInTheDocument();
}

async function savedBill(user: UserEvent) {
  await user.click(button("Salvar conta"));
  await waitFor(() => expect(mocks.createExpense).toHaveBeenCalledTimes(1));
  return mocks.createExpense.mock.calls[0][0];
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mocks.search = new URLSearchParams();
  mocks.createExpense.mockResolvedValue({ groupId: "g1", ledgerVersion: 1, eventId: 1, expenseId: "exp-1" });
  useDraftStore.getState().reset();
  useAppStore.getState().reset();
  useAppStore.setState({
    me,
    bootstrapStatus: "ready",
    groups: {
      g1: snapshot("g1", {
        group: { ...snapshot("g1").group, name: "Viagem" },
        members: [namedMember(me.id, "accepted", me.name), jurema],
      }),
      g2: snapshot("g2", {
        group: { ...snapshot("g2").group, name: "Sítio" },
        members: [namedMember(me.id, "accepted", me.name), jurema],
      }),
    },
    groupOrder: ["g1", "g2"],
    ledgerRead: readyReads("g1", "g2"),
  });
  setDraftOwner(me.id);
});

describe("a service fee typed as a number that is not a percentage", () => {
  it("keeps a new bill on the first screen instead of going on with 100%", async () => {
    const user = userEvent.setup();
    render(<NewBillPage />);
    await user.type(await screen.findByRole("textbox", { name: "Nome da conta" }), "Barraca da Dalva");
    await user.click(button("Por item"));
    await user.type(textbox("Nome do item novo"), "Moqueca");
    await user.type(textbox("Preço unitário"), "735,27");
    await user.click(button("Adicionar"));

    await typeFee(user, "1000");

    expect(textbox("Taxa de serviço (%)")).toHaveAccessibleDescription("Use um número de 0 a 100.");
    expect(button("Continuar")).toBeDisabled();

    await typeFee(user, "10");
    await user.click(button("Continuar"));
    await user.click(button("Viagem"));
    await user.click(button("Tudo igual pra todos"));
    const { header, payload } = await savedBill(user);

    expect(header.serviceFeeBasisPoints).toBe(1000);
    expect(header.totalCents).toBe(80880);
    expect(payload.shares).toEqual([40441, 40439]);
  });

  it("is not saved as the percentage that was read halfway through typing", async () => {
    keepDraft();
    const user = userEvent.setup();
    render(<NewBillPage />);
    await openBillLine(user);

    await typeFee(user, "1255");
    await user.click(button("Salvar conta"));

    expect(mocks.createExpense).not.toHaveBeenCalled();
    expect(button("OK")).toBeDisabled();
    expectToWaitForFee();

    await typeFee(user, "12,55");
    const { header, payload } = await savedBill(user);

    expect(header.serviceFeeBasisPoints).toBe(1255);
    expect(header.totalCents).toBe(46033);
    expect(payload.shares).toEqual([23017, 23016]);
    expect(payload.payers).toEqual([{ participantIndex: 0, amountCents: 46033 }]);
  });

  it("still waits to be corrected after the bill moves to another group", async () => {
    keepDraft();
    const user = userEvent.setup();
    render(<NewBillPage />);
    await openBillLine(user);
    await typeFee(user, "1000");

    await user.click(button(/^Com Viagem/));
    await user.click(button(/Trocar$/));
    await user.click(button("Sítio"));
    await user.click(button("Tudo igual pra todos"));

    expectToWaitForFee();
  });

  it("still waits to be corrected after the draft is left and opened again", async () => {
    keepDraft();
    const user = userEvent.setup();
    const page = render(<NewBillPage />);
    await openBillLine(user);
    await typeFee(user, "1000");
    page.unmount();

    render(<NewBillPage />);
    await openBillLine(user);

    expectToWaitForFee();
    expect(textbox("Taxa de serviço (%)")).toHaveValue("1000");
  });

  it("can be corrected on the first screen", async () => {
    keepDraft();
    const user = userEvent.setup();
    render(<NewBillPage />);
    await openBillLine(user);
    await typeFee(user, "1255");
    await user.click(button(/^Com Viagem/));
    await openBillLine(user);
    expect(button("Continuar")).toBeDisabled();

    await typeFee(user, "12");
    await user.click(button("Continuar"));
    const { header, payload } = await savedBill(user);

    expect(header.serviceFeeBasisPoints).toBe(1200);
    expect(header.totalCents).toBe(45808);
    expect(payload.shares).toEqual([22904, 22904]);
  });

  it("does not hold back a bill that went back to one total", async () => {
    keepDraft();
    const user = userEvent.setup();
    render(<NewBillPage />);
    await openBillLine(user);
    await typeFee(user, "1255");

    await user.click(button("Só o total"));
    await user.click(await screen.findByRole("button", { name: "Trocar" }));
    await user.clear(textbox("Valor total"));
    await user.type(textbox("Valor total"), "460,33");
    const { header, payload } = await savedBill(user);

    expect(header.serviceFeeBasisPoints).toBe(0);
    expect(header.totalCents).toBe(46033);
    expect(payload.shares).toEqual([23017, 23016]);
  });

  it("does not hold back a bill whose items were all removed, where its field is gone", async () => {
    keepDraft();
    useDraftStore.getState().updateExpense({ fixedFees: 500 });
    const user = userEvent.setup();
    render(<NewBillPage />);
    await user.click(await screen.findByRole("button", { name: /^Com Viagem/ }));
    await openBillLine(user);
    await typeFee(user, "1000");
    expect(button("Continuar")).toBeDisabled();

    await user.click(button("Remover Pirão"));

    expect(screen.queryByRole("textbox", { name: "Taxa de serviço (%)" })).not.toBeInTheDocument();
    expect(button("Continuar")).toBeEnabled();
  });
});
