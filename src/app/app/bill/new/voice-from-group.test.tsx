import { act, render, screen, waitFor, type RenderResult } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import toast from "react-hot-toast";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setDraftOwner } from "@/expenses/application/draft-owner";
import { useDraftStore } from "@/expenses/application/draft-store";
import type { SpokenExpense } from "@/expenses/domain/parsed-expense";
import { grantAiConsent } from "@/expenses/infrastructure/ai-consent";
import { GroupExpensesSection } from "@/expenses/ui/list/group-expenses-section";
import "@/expenses/ui/wizard/type-step";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { me, namedMember, readyReads, snapshot } from "@/test/store-fixtures";
import NewBillPage from "./page";

const mocks = vi.hoisted(() => ({
  search: new URLSearchParams(),
  router: { push: vi.fn(), replace: vi.fn() },
  createExpense: vi.fn(),
  startDirectMessage: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => mocks.router,
  useSearchParams: () => mocks.search,
}));
vi.mock("@/expenses/application/load-expenses", () => ({
  loadExpense: vi.fn(async () => undefined),
  loadMoreExpenses: vi.fn(async () => undefined),
}));
vi.mock("@/expenses/application/save-expense", () => ({
  createExpense: mocks.createExpense,
  editExpense: vi.fn(),
  expenseGroupId: vi.fn(),
}));
vi.mock("@/expenses/application/create-expense-with-group", () => ({ createExpenseWithGroup: vi.fn() }));
vi.mock("@/groups/application/start-direct-message", () => ({
  dmErrorMessage: (error: unknown) => String(error),
  startDirectMessage: mocks.startDirectMessage,
}));
vi.mock("@/groups/application/invite-member", () => ({ inviteMember: vi.fn() }));
vi.mock("react-hot-toast", () => ({ default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

const alice = namedMember(me.id, "accepted", me.name);
const nair = namedMember("user-2", "accepted", "Nair Bastos");
const ivo = namedMember("user-3", "accepted", "Ivo Sampaio");
const volleyball = [alice, nair, ivo];

const WAITING_BILL = "Salve a conta pendente antes de criar outra.";
const SPOKEN: SpokenExpense = {
  title: "Rede nova",
  amountCents: 13_950,
  expenseType: "single_amount",
  items: [],
  participants: [],
  merchantName: null,
};

class SpokenOnce {
  onstart: (() => void) | null = null;
  onresult: ((event: unknown) => void) | null = null;
  onend: (() => void) | null = null;
  start() {
    setTimeout(() => {
      this.onstart?.();
      this.onresult?.({ results: [Object.assign([{ transcript: "rede nova 139 e 50" }], { isFinal: true })] });
      setTimeout(() => this.onend?.());
    });
  }
  stop() {}
  abort() {}
}

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const review = () => screen.queryByRole("region", { name: "Confira sua conta" });

function openWizard(query: string) {
  mocks.search = new URLSearchParams(query);
  return render(<NewBillPage />);
}

const openGroupBills = () => render(<GroupExpensesSection groupId="g2" members={volleyball} />);

async function answerWhat(user: UserEvent, title: string, amount: string) {
  await user.type(await screen.findByRole("textbox", { name: "Nome da conta" }), title);
  await user.type(screen.getByRole("textbox", { name: "Valor total" }), amount);
  await user.click(button("OK"));
}

async function leave(user: UserEvent, page: RenderResult) {
  await user.click(button("Fechar"));
  await user.click(button("Sair e guardar"));
  page.unmount();
}

async function speakBill(user: UserEvent) {
  await user.click(button("Adicionar conta por voz"));
  await user.click(button("Gravar conta"));
  await screen.findByRole("region", { name: "Confira sua conta" });
}

async function leaveWhileConversationOpens(user: UserEvent) {
  const { promise, resolve } = Promise.withResolvers<{ groupId: string; created: boolean }>();
  mocks.startDirectMessage.mockReturnValue(promise);
  const wizard = openWizard("");
  await answerWhat(user, "Uber", "47,86");
  await user.click(button("Nair"));
  await user.click(button("Continuar com Nair"));
  await user.click(button("Salvar conta"));
  await waitFor(() => expect(mocks.startDirectMessage).toHaveBeenCalledTimes(1));
  await leave(user, wizard);
  return {
    sendBill: async () => {
      await act(async () => {
        resolve({ groupId: "dm-1", created: true });
        await promise;
      });
      await waitFor(() => expect(mocks.createExpense).toHaveBeenCalledTimes(1));
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.stubGlobal("SpeechRecognition", SpokenOnce);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json(SPOKEN)),
  );
  mocks.createExpense.mockReset();
  useDraftStore.getState().reset();
  useAppStore.getState().reset();
  useAppStore.setState({
    hydrated: true,
    me,
    bootstrapStatus: "ready",
    groups: {
      g1: snapshot("g1", { group: { ...snapshot("g1").group, name: "Sítio em Itu" }, members: [alice, nair] }),
      g2: snapshot("g2", { group: { ...snapshot("g2").group, name: "Vôlei de praia" }, members: volleyball }),
    },
    groupOrder: ["g1", "g2"],
    ledgerRead: readyReads("g1", "g2"),
  });
  setDraftOwner(me.id);
  grantAiConsent(me.id);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("a bill spoken in the wizard", () => {
  async function speakOfNairAndZeca() {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          ...SPOKEN,
          participants: [
            { spokenName: "Nair", matchedHandle: nair.user.handle, confidence: "high" },
            { spokenName: "Zeca", matchedHandle: null, confidence: "low" },
          ],
        }),
      ),
    );
    const user = userEvent.setup();
    openWizard("groupId=g2");
    await user.click(await screen.findByRole("button", { name: "Falar" }));
    await user.click(button("Gravar conta"));
    await screen.findByRole("region", { name: "Confira sua conta" });
    return user;
  }

  it("takes the member and the guest it names into the group it started from", async () => {
    const user = await speakOfNairAndZeca();
    await user.click(button("Atribuir Zeca"));
    await user.click(await screen.findByRole("button", { name: "Adicionar Zeca como convidado" }));
    await user.click(button("Confirmar"));
    const draft = useDraftStore.getState();
    expect(draft.expense).toMatchObject({ title: "Rede nova", groupId: "g2" });
    expect(draft.participants.map((person) => person.id)).toEqual([me.id, nair.userId]);
    expect(draft.guests).toMatchObject([{ name: "Zeca", remoteId: null }]);
  });

  it("takes a guest it names for the one the group already has", async () => {
    const { groups } = useAppStore.getState();
    const zeca = { id: "guest-zeca", displayName: "Zeca", expenseId: "net", billCount: 1 };
    useAppStore.setState({ groups: { ...groups, g2: { ...groups.g2, guests: [zeca] } } });
    const user = await speakOfNairAndZeca();
    await user.click(button("Confirmar"));
    expect(useDraftStore.getState().guests).toEqual([{ id: zeca.id, name: "Zeca", remoteId: zeca.id }]);
  });
});

describe("a bill spoken in a group that has guests", () => {
  it("uses the guest the group already has instead of creating another one", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          ...SPOKEN,
          participants: [{ spokenName: "Mari", matchedHandle: null, confidence: "low" }],
        }),
      ),
    );
    const guests = [{ id: "guest-mari", displayName: "Mari", expenseId: "e1", billCount: 1 }];
    useAppStore.setState((state) => ({ groups: { ...state.groups, g2: { ...state.groups.g2, guests } } }));
    const user = userEvent.setup();
    openGroupBills();
    await speakBill(user);
    expect(screen.getByText("Convidado existente")).toBeInTheDocument();
    await user.click(button("Confirmar"));

    expect(useDraftStore.getState().guests).toEqual([{ id: "guest-mari", name: "Mari", remoteId: "guest-mari" }]);
  });

  it("asks which one it is when two have the name, and a new guest is a third person", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          ...SPOKEN,
          participants: [{ spokenName: "João", matchedHandle: null, confidence: "low" }],
        }),
      ),
    );
    const guests = ["guest-joao-1", "guest-joao-2"].map((id) => ({
      id,
      displayName: "João",
      expenseId: "e1",
      billCount: 1,
    }));
    useAppStore.setState((state) => ({ groups: { ...state.groups, g2: { ...state.groups.g2, guests } } }));
    const user = userEvent.setup();
    openGroupBills();
    await speakBill(user);
    expect(screen.queryByText("Convidado existente")).not.toBeInTheDocument();
    await user.click(button(/^Atribuir/));
    await user.click(button("Adicionar João como convidado"));
    expect(screen.getByText("Novo convidado")).toBeInTheDocument();
    await user.click(button("Confirmar"));

    const [added, ...others] = useDraftStore.getState().guests;
    expect(others).toEqual([]);
    expect(added).toMatchObject({ name: "João 3", remoteId: null });
    expect(["guest-joao-1", "guest-joao-2"]).not.toContain(added.mintedId);
  });
});

describe("a bill spoken in a group while another one waits for the server", () => {
  it("is only recorded after the waiting bill is saved, and both land once in their own groups", async () => {
    const user = userEvent.setup();
    mocks.createExpense.mockRejectedValueOnce(new RequestError("network"));
    const first = openWizard("groupId=g1");
    await answerWhat(user, "Gás do sítio", "61,38");
    await user.click(button("Salvar conta"));
    await waitFor(() => expect(button("Salvar conta")).toBeEnabled());
    await leave(user, first);
    vi.mocked(toast.error).mockClear();

    const refused = openGroupBills();
    await user.click(button("Adicionar conta por voz"));
    expect(toast.error).toHaveBeenCalledWith(WAITING_BILL);
    expect(screen.queryByRole("button", { name: "Gravar conta" })).not.toBeInTheDocument();
    refused.unmount();

    mocks.createExpense.mockResolvedValueOnce({ groupId: "g1", ledgerVersion: 1, eventId: 1, expenseId: "exp-1" });
    const again = openWizard("groupId=g2");
    await user.click(await screen.findByRole("button", { name: "Salvar conta" }));
    await waitFor(() => expect(mocks.router.replace).toHaveBeenCalledWith("/app/bill/exp-1"));
    again.unmount();

    const group = openGroupBills();
    await speakBill(user);
    await user.click(button("Confirmar"));
    expect(mocks.router.push).toHaveBeenLastCalledWith("/app/bill/new?groupId=g2&resume=1");
    group.unmount();

    mocks.createExpense.mockResolvedValueOnce({ groupId: "g2", ledgerVersion: 1, eventId: 2, expenseId: "exp-2" });
    openWizard("groupId=g2&resume=1");
    expect(await screen.findByRole("button", { name: /^Mudar Rede nova/ })).toHaveTextContent(/R\$\s139,50/);
    await user.click(button("Salvar conta"));
    await waitFor(() => expect(mocks.createExpense).toHaveBeenCalledTimes(3));

    const [[lost], [resent], [spoken]] = mocks.createExpense.mock.calls;
    expect(resent).toEqual(lost);
    expect(resent).toMatchObject({
      groupId: "g1",
      header: { title: "Gás do sítio", totalCents: 6138 },
      payload: { shares: [3069, 3069] },
    });
    expect(spoken).toMatchObject({
      groupId: "g2",
      header: { title: "Rede nova", totalCents: 13_950 },
      payload: { shares: [4650, 4650, 4650] },
    });
    expect(spoken.clientId).not.toBe(lost.clientId);
  });

  it("stays on screen when the other bill goes out during the review", async () => {
    const user = userEvent.setup();
    mocks.createExpense.mockReturnValue(Promise.withResolvers().promise);
    const { sendBill } = await leaveWhileConversationOpens(user);
    openGroupBills();
    await speakBill(user);
    await sendBill();
    mocks.router.push.mockClear();

    await user.click(button("Confirmar"));

    expect(toast.error).toHaveBeenCalledWith(WAITING_BILL);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(review()).toHaveTextContent("Rede nova");
    expect(mocks.router.push).not.toHaveBeenCalled();
  });

  it("stays on screen when the other bill goes out before its draft is given up", async () => {
    const user = userEvent.setup();
    mocks.createExpense.mockReturnValue(Promise.withResolvers().promise);
    const { sendBill } = await leaveWhileConversationOpens(user);
    openGroupBills();
    await speakBill(user);
    await user.click(button("Confirmar"));
    expect(await screen.findByRole("dialog")).toHaveTextContent("Substituir a conta em rascunho?");
    await sendBill();
    mocks.router.push.mockClear();

    await user.click(button("Descartar rascunho"));

    expect(review()).toHaveTextContent("Rede nova");
    expect(toast.error).toHaveBeenCalledWith(WAITING_BILL);
    expect(mocks.router.push).not.toHaveBeenCalled();
  });
});
