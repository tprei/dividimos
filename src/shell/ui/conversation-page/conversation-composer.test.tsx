import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { draftAttempts } from "@/conversations/application/quick-expense-attempts";
import { useQuickExpenses } from "@/conversations/ui/quick-actions/use-quick-expenses";
import { createExpense } from "@/expenses/application/save-expense";
import type { TypedExpense } from "@/expenses/domain/parsed-expense";
import { __resetAiConsentForTests, grantAiConsent } from "@/expenses/infrastructure/ai-consent";
import { clearAttemptIds } from "@/ledger/infrastructure/attempt-storage";
import type { Person } from "@/people/domain/person";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { me } from "@/test/store-fixtures";
import { ConversationComposer } from "./conversation-composer";

vi.mock("@/expenses/application/save-expense", () => ({
  createExpense: vi.fn(),
  isExpenseRecorded: vi.fn(async () => false),
}));
vi.mock("@/shared/device/sounds", () => ({ playSound: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

const GROUP = "dm-jurema";
const jurema: Person = { id: "user-jurema", handle: "jurema", name: "Jurema Tupã", avatarUrl: null, isBot: false };
const others = [jurema];

const acai: TypedExpense = {
  title: "Açaí",
  amountCents: 1754,
  expenseType: "single_amount",
  splitType: "equal",
  allocations: [],
  items: [],
  participants: [],
  payerHandle: "SELF",
  merchantName: null,
  confidence: "high",
};
const pousada: TypedExpense = { ...acai, title: "Pousada", amountCents: 32750 };

function Composer() {
  const quick = useQuickExpenses({ me, groupId: GROUP, others });
  return <ConversationComposer me={me} groupId={GROUP} counterparty={jurema} quick={quick} />;
}

function openChat() {
  const user = userEvent.setup();
  const { unmount } = render(<Composer />);
  const card = () => screen.queryByTestId("chat-draft-card");
  return {
    user,
    card,
    leave: unmount,
    writeBill: async (text: string, parsed: TypedExpense) => {
      vi.mocked(fetch).mockResolvedValueOnce(Response.json(parsed));
      await user.click(screen.getByRole("button", { name: "Adicionar" }));
      await user.click(screen.getByRole("button", { name: "Conta com IA" }));
      await user.type(screen.getByRole("textbox", { name: "Descrever conta com IA" }), text);
      await user.click(screen.getByRole("button", { name: "Registrar conta com IA" }));
      await waitFor(() => expect(screen.getByTestId("draft-title")).toHaveTextContent(parsed.title));
    },
  };
}

describe("bills written with AI one after the other in a conversation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearAttemptIds();
    draftAttempts.setState({ entries: {} });
    useAppStore.getState().reset();
    useAppStore.setState({ me });
    grantAiConsent(me.id);
    vi.stubGlobal("fetch", vi.fn());
    vi.mocked(createExpense).mockImplementation(async ({ groupId, clientId }) => ({
      groupId,
      ledgerVersion: 2,
      eventId: null,
      expenseId: clientId,
      versionNo: 1,
    }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    __resetAiConsentForTests();
  });

  it("asks to confirm the second bill and saves it as its own", async () => {
    const { user, card, writeBill } = openChat();
    await writeBill("açaí 17,54", acai);
    await user.click(screen.getByRole("button", { name: "Confirmar" }));
    await waitFor(() => expect(card()).not.toBeInTheDocument());

    await writeBill("pousada 327,50", pousada);
    expect(createExpense).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Confirmada")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Confirmar" }));
    await waitFor(() => expect(card()).not.toBeInTheDocument());

    const sent = vi.mocked(createExpense).mock.calls.map(([input]) => input);
    expect(sent.map(({ header, payload }) => [header.title, header.totalCents, payload.shares])).toEqual([
      ["Açaí", 1754, [877, 877]],
      ["Pousada", 32750, [16375, 16375]],
    ]);
    expect(sent[1].clientId).not.toBe(sent[0].clientId);
  });

  it("starts a bill without the error of the one discarded before it", async () => {
    const { user, card, writeBill } = openChat();
    await writeBill("açaí 17,54 com a Iara", {
      ...acai,
      participants: [{ spokenName: "Iara", matchedHandle: null, confidence: "low" }],
    });
    await user.click(screen.getByRole("button", { name: "Confirmar" }));
    expect(await screen.findByText("Não consegui identificar todas as pessoas.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Descartar" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Descartar" }));
    await waitFor(() => expect(card()).not.toBeInTheDocument());

    await writeBill("pousada 327,50", pousada);
    expect(screen.queryByText("Não consegui identificar todas as pessoas.")).not.toBeInTheDocument();
    expect(createExpense).not.toHaveBeenCalled();
  });

  it("starts a bill without the refusal of one retried after leaving the conversation", async () => {
    vi.mocked(createExpense).mockRejectedValueOnce(new RequestError("network"));
    const before = openChat();
    await before.writeBill("açaí 17,54", acai);
    await before.user.click(screen.getByRole("button", { name: "Confirmar" }));
    expect(await screen.findByTestId("draft-unknown")).toBeInTheDocument();
    before.leave();

    vi.mocked(createExpense).mockRejectedValueOnce(new RequestError("keys_rate_limited"));
    const { user, card, writeBill } = openChat();
    await user.click(screen.getByRole("button", { name: "Confirmar" }));
    await waitFor(() => expect(card()).not.toBeInTheDocument());

    await writeBill("pousada 327,50", pousada);
    expect(screen.queryByTestId("draft-error")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirmar" })).toBeEnabled();
  });
});
