import { render, screen, waitFor } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chargeAttempts, draftAttempts, splitAttempts } from "@/conversations/application/quick-expense-attempts";
import { GroupComposer } from "@/conversations/ui/composer/group-composer";
import { useQuickExpenses } from "@/conversations/ui/quick-actions/use-quick-expenses";
import { useDraftStore } from "@/expenses/application/draft-store";
import type { TypedExpense } from "@/expenses/domain/parsed-expense";
import { __resetAiConsentForTests, grantAiConsent } from "@/expenses/infrastructure/ai-consent";
import "@/expenses/ui/wizard/type-step";
import { clearAttemptIds } from "@/ledger/infrastructure/attempt-storage";
import { ConversationComposer } from "@/shell/ui/conversation-page/conversation-composer";
import { useAppStore } from "@/store/app-store";
import { me, namedMember, readyReads, snapshot } from "@/test/store-fixtures";
import NewBillPage from "./page";

const mocks = vi.hoisted(() => ({
  push: vi.fn<(url: string) => void>(),
  search: new URLSearchParams(),
  createExpense: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, replace: vi.fn() }),
  useSearchParams: () => mocks.search,
}));
vi.mock("@/expenses/application/load-expenses", () => ({ loadExpense: vi.fn(async () => undefined) }));
vi.mock("@/expenses/application/save-expense", () => ({
  createExpense: mocks.createExpense,
  editExpense: vi.fn(),
  expenseGroupId: vi.fn(async () => "g1"),
}));
vi.mock("react-hot-toast", () => ({ default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

const alice = namedMember(me.id, "accepted", me.name);
const iracema = namedMember("user-iracema", "accepted", "Iracema Teles");
const davi = namedMember("user-davi", "accepted", "Davi Prado");
const group = snapshot("g1", { members: [alice, iracema, davi] });
const others = [iracema.user];

const pousada: TypedExpense = {
  title: "Pousada",
  amountCents: 23558,
  expenseType: "single_amount",
  splitType: "custom",
  allocations: [
    { participantHandle: iracema.user.handle, shareAmountCents: 4535 },
    { participantHandle: "SELF", shareAmountCents: 19023 },
  ],
  items: [],
  participants: [],
  payerHandle: iracema.user.handle,
  merchantName: null,
  confidence: "high",
};

function Conversation() {
  const quick = useQuickExpenses({ me, groupId: "g1", others });
  return <ConversationComposer me={me} groupId="g1" counterparty={iracema.user} quick={quick} />;
}

async function saveInWizard(user: UserEvent, leaveChat: () => void) {
  expect(mocks.createExpense).not.toHaveBeenCalled();
  expect(mocks.push).toHaveBeenCalledTimes(1);
  mocks.search = new URL(mocks.push.mock.calls[0][0], "https://dividimos.test").searchParams;
  leaveChat();
  render(<NewBillPage />);
  await user.click(await screen.findByRole("button", { name: "Salvar conta" }));
  await waitFor(() => expect(mocks.createExpense).toHaveBeenCalledTimes(1));
  const { groupId, header, payload } = mocks.createExpense.mock.calls[0][0];
  return { groupId, header, payload };
}

describe("a bill split from the group chat and one from the wizard", () => {
  const nina = namedMember("user-nina", "invited", "Nina Teles");
  const lu = { id: "guest-lu", displayName: "Lu", expenseId: "e1", billCount: 1 };
  const joao = { id: "guest-joao", displayName: "João", expenseId: "e0", billCount: 1 };
  const user = (userId: string) => ({ kind: "user", userId });
  const guest = (guestId: string, displayName: string) => ({ kind: "guest", guestId, displayName });

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    clearAttemptIds();
    splitAttempts.setState({ entries: {} });
    mocks.search = new URLSearchParams("groupId=g1");
    mocks.createExpense.mockResolvedValue({ groupId: "g1", ledgerVersion: 1, eventId: 1, expenseId: "exp-1" });
    useDraftStore.getState().reset();
    useAppStore.getState().reset();
  });

  const participantsSent = () => mocks.createExpense.mock.calls.map(([{ payload }]) => payload.participants);

  it.each([
    {
      last: "left a member and a guest out",
      lastBillPeople: [me.id, "user-iracema", "guest-lu"],
      expected: [user(me.id), user("user-iracema"), guest("guest-lu", "Lu")],
    },
    {
      last: "had somebody who has not accepted the invitation",
      lastBillPeople: [me.id, "user-nina"],
      expected: [user(me.id), user("user-nina")],
    },
    {
      last: "was without me",
      lastBillPeople: ["user-davi", "guest-joao"],
      expected: [user(me.id), user("user-davi"), guest("guest-joao", "João")],
    },
    {
      last: "had only people who left",
      lastBillPeople: ["somebody-who-left"],
      expected: [
        user(me.id),
        user("user-iracema"),
        user("user-davi"),
        user("user-nina"),
        guest("guest-lu", "Lu"),
        guest("guest-joao", "João"),
      ],
    },
  ])("start with the same people when the last bill $last", async ({ lastBillPeople, expected }) => {
    const trip = snapshot("g1", { members: [alice, iracema, davi, nina], guests: [lu, joao], lastBillPeople });
    useAppStore.setState({
      me,
      groups: { g1: trip },
      groupOrder: ["g1"],
      ledgerRead: readyReads("g1"),
      bootstrapStatus: "ready",
    });
    const tap = userEvent.setup();
    const chat = render(<GroupComposer me={me} group={trip} debts={[]} locked={false} moneyReady />);
    await tap.click(screen.getByRole("button", { name: "Adicionar" }));
    await tap.click(screen.getByRole("button", { name: "Dividir conta" }));
    await tap.type(screen.getByTestId("quick-split-title"), "Uber");
    await tap.type(screen.getByRole("textbox", { name: "Valor total" }), "84,00");
    await tap.click(screen.getByTestId("quick-split-confirm"));
    await waitFor(() => expect(mocks.createExpense).toHaveBeenCalledTimes(1));
    chat.unmount();

    render(<NewBillPage />);
    await tap.type(await screen.findByRole("textbox", { name: "Nome da conta" }), "Uber");
    await tap.type(screen.getByRole("textbox", { name: "Valor total" }), "84,00");
    await tap.click(screen.getByRole("button", { name: "OK" }));
    await tap.click(screen.getByRole("button", { name: "Salvar conta" }));
    await waitFor(() => expect(mocks.createExpense).toHaveBeenCalledTimes(2));

    expect(participantsSent()).toEqual([expected, expected]);
  });
});

describe("a bill taken from a chat form to the wizard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    clearAttemptIds();
    chargeAttempts.setState({ entries: {} });
    draftAttempts.setState({ entries: {} });
    mocks.search = new URLSearchParams();
    mocks.createExpense.mockResolvedValue({ groupId: "g1", ledgerVersion: 1, eventId: 1, expenseId: "exp-1" });
    useDraftStore.getState().reset();
    useAppStore.getState().reset();
    useAppStore.setState({ me, groups: { g1: group }, groupOrder: ["g1"], bootstrapStatus: "ready" });
    grantAiConsent(me.id);
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    __resetAiConsentForTests();
  });

  async function chargeWithMoreOptions(whoPaid: "me" | "iracema") {
    const user = userEvent.setup();
    const { unmount } = render(<GroupComposer me={me} group={group} debts={[]} locked={false} moneyReady />);
    await user.click(screen.getByRole("button", { name: "Adicionar" }));
    await user.click(screen.getByRole("button", { name: "Nova cobrança" }));
    await user.click(screen.getByRole("radio", { name: /Iracema/ }));
    await user.type(screen.getByTestId("quick-charge-amount"), "121,93");
    if (whoPaid === "iracema") await user.click(screen.getByTestId("quick-charge-payer-other"));
    await user.click(screen.getByRole("button", { name: "Mais opções" }));
    return saveInWizard(user, unmount);
  }

  it("still charges the other person the whole amount", async () => {
    expect(await chargeWithMoreOptions("me")).toMatchObject({
      groupId: "g1",
      header: { totalCents: 12193 },
      payload: {
        participants: [
          { kind: "user", userId: "user-1" },
          { kind: "user", userId: "user-iracema" },
        ],
        shares: [0, 12193],
        payers: [{ participantIndex: 0, amountCents: 12193 }],
      },
    });
  });

  it("still leaves the whole amount to me when the other person paid", async () => {
    expect(await chargeWithMoreOptions("iracema")).toMatchObject({
      header: { totalCents: 12193 },
      payload: {
        participants: [
          { kind: "user", userId: "user-1" },
          { kind: "user", userId: "user-iracema" },
        ],
        shares: [12193, 0],
        payers: [{ participantIndex: 1, amountCents: 12193 }],
      },
    });
  });

  async function editAiCard(parsed: Partial<TypedExpense>) {
    const user = userEvent.setup();
    vi.mocked(fetch).mockResolvedValueOnce(Response.json(parsed));
    const { unmount } = render(<Conversation />);
    await user.click(screen.getByRole("button", { name: "Adicionar" }));
    await user.click(screen.getByRole("button", { name: "Conta com IA" }));
    await user.type(
      screen.getByRole("textbox", { name: "Descrever conta com IA" }),
      "pousada 235,58, 45,35 da Iracema",
    );
    await user.click(screen.getByRole("button", { name: "Registrar conta com IA" }));
    await user.click(await screen.findByRole("button", { name: "Editar" }));
    return saveInWizard(user, unmount);
  }

  it("keeps the parts the AI card showed", async () => {
    expect(await editAiCard(pousada)).toMatchObject({
      header: { title: "Pousada", totalCents: 23558 },
      payload: {
        participants: [
          { kind: "user", userId: "user-1" },
          { kind: "user", userId: "user-iracema" },
        ],
        shares: [19023, 4535],
        payers: [{ participantIndex: 1, amountCents: 23558 }],
        splitMethod: "fixed",
      },
    });
  });

  it("splits equally when the AI parts do not add up to the total", async () => {
    const allocations = [
      { participantHandle: iracema.user.handle, shareAmountCents: 4535 },
      { participantHandle: "SELF", shareAmountCents: 0 },
    ];
    expect(await editAiCard({ ...pousada, allocations })).toMatchObject({ payload: { shares: [11779, 11779] } });
  });

  it("splits an equal AI bill equally", async () => {
    const parsed = { ...pousada, splitType: "equal" as const, allocations: undefined };
    expect(await editAiCard(parsed)).toMatchObject({ payload: { shares: [11779, 11779] } });
  });
});
