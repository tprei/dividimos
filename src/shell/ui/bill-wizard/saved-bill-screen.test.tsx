import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadExpense } from "@/expenses/application/load-expenses";
import type { SavedBill } from "@/expenses/ui/wizard/use-wizard-submit";
import { createGuestClaimToken } from "@/groups/application/claim-guest";
import { useKeyStore } from "@/keys/application/keys-store";
import { useAppStore } from "@/store/app-store";
import { expenseReadKey } from "@/store/read-keys";
import { makeExpenseDetail, makeGuestParticipant, makeUserParticipant } from "@/test/fixtures";
import { me, namedMember, snapshot } from "@/test/store-fixtures";
import { SavedBillScreen } from "./saved-bill-screen";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("react-hot-toast", () => ({ default: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/expenses/application/load-expenses", () => ({ loadExpense: vi.fn() }));
vi.mock("@/groups/application/claim-guest", () => ({
  createGuestClaimToken: vi.fn(),
  renewGuestClaimToken: vi.fn(() => new Promise(() => undefined)),
  revokeGuestClaimToken: vi.fn(),
}));

const BILL: SavedBill = {
  expenseId: "exp-1",
  title: "Churrasco",
  occurredOn: "2026-07-27",
  totalCents: 18600,
  guests: [{ participantIndex: 1, draftId: "draft-mari", name: "Mari", shareCents: 9300, phone: null }],
};

const DETAIL = makeExpenseDetail({
  expense: { id: "exp-1", groupId: "group-1" },
  participants: [
    makeUserParticipant(0, 9300, 18600),
    makeGuestParticipant(1, 9300, { id: "guest-mari", displayName: "Mari", claimLinkGeneration: 0 }),
  ],
});

function renderSaved(bill: SavedBill = BILL) {
  const onStartAnother = vi.fn();
  render(<SavedBillScreen bill={bill} isEditing={false} onStartAnother={onStartAnother} onClose={vi.fn()} />);
  return { onStartAnother, user: userEvent.setup() };
}

const sendButton = () => screen.getByRole("button", { name: "Mandar link pra Mari" });

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  useAppStore.getState().reset();
  useAppStore.setState({ me });
  useKeyStore.setState({ status: "ready", groupEpochs: { "group-1": 1 } });
  vi.mocked(createGuestClaimToken).mockResolvedValue({
    token: "gst1_newtoken",
    linkKey: "K".repeat(43),
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    sealedAt: { groupId: "group-1", epoch: 1 },
    versionNo: 1,
  });
});

describe("SavedBillScreen", () => {
  it("shows each guest's part, waits for the saved bill and then makes the link asked for", async () => {
    const read = Promise.withResolvers<void>();
    vi.mocked(loadExpense).mockReturnValue(read.promise);
    const { user } = renderSaved();

    expect(screen.getByRole("status")).toHaveTextContent("Conta salva");
    expect(screen.getByRole("list", { name: "Convidados" })).toHaveTextContent(/Mari.*parte de R\$\s93,00/);

    await user.click(sendButton());
    expect(sendButton()).toHaveAttribute("aria-busy", "true");
    expect(createGuestClaimToken).not.toHaveBeenCalled();

    await act(async () => {
      useAppStore.setState({ expenseDetails: { "exp-1": DETAIL } });
      read.resolve();
    });

    expect(await screen.findByRole("dialog", { name: "Convidar Mari" })).toBeInTheDocument();
    await waitFor(() => expect(createGuestClaimToken).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole("button", { name: "Mandar no WhatsApp" })).toBeEnabled();
  });

  it("says the guest is in when they enter while their link is on screen", async () => {
    vi.mocked(loadExpense).mockResolvedValue(undefined);
    useAppStore.setState({ expenseDetails: { "exp-1": DETAIL } });
    const { user } = renderSaved();
    await user.click(sendButton());
    await screen.findByRole("button", { name: "Mandar no WhatsApp" });

    const mariana = namedMember("user-mari", "accepted", "Mariana Lopes");
    act(() => {
      useAppStore.setState({
        groups: {
          "group-1": snapshot("group-1", {
            members: [mariana],
            formerGuests: [{ id: "guest-mari", displayName: "Mari", claimedBy: mariana.userId }],
          }),
        },
        expenseDetails: {
          "exp-1": {
            ...DETAIL,
            participants: [
              DETAIL.participants[0],
              makeUserParticipant(1, 9300, 0, { ...mariana.user, avatarUrl: null }),
            ],
          },
        },
      });
    });

    expect(screen.getByRole("dialog", { name: "Convidar Mari" })).toHaveTextContent("Mari já entrou no grupo.");
    expect(screen.queryByRole("button", { name: "Mandar no WhatsApp" })).not.toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(sendButton()).not.toHaveAttribute("aria-busy", "true");
  });

  it("offers another try when the saved bill cannot be read", async () => {
    vi.mocked(loadExpense).mockImplementationOnce(async () => {
      useAppStore.setState({ reads: { [expenseReadKey("exp-1")]: { status: "error", code: "network" } } });
      throw new Error("offline");
    });
    const { user } = renderSaved();

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(sendButton()).toBeDisabled();

    vi.mocked(loadExpense).mockImplementationOnce(async () => {
      useAppStore.setState({
        expenseDetails: { "exp-1": DETAIL },
        reads: { [expenseReadKey("exp-1")]: { status: "ready" } },
      });
    });
    await user.click(screen.getByRole("button", { name: "Tentar de novo" }));

    await waitFor(() => expect(sendButton()).toBeEnabled());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("starts another bill, and asks for nothing when nobody needs a link", async () => {
    vi.mocked(loadExpense).mockResolvedValue(undefined);
    const { user, onStartAnother } = renderSaved();
    await user.click(screen.getByRole("button", { name: "Começar outra" }));
    expect(onStartAnother).toHaveBeenCalledTimes(1);
  });

  it("only confirms while the bill page is on its way when there are no guests", () => {
    renderSaved({ ...BILL, guests: [] });
    expect(screen.getByRole("status")).toHaveTextContent("Conta salva");
    expect(screen.queryByRole("list", { name: "Convidados" })).not.toBeInTheDocument();
    expect(loadExpense).not.toHaveBeenCalled();
  });
});
