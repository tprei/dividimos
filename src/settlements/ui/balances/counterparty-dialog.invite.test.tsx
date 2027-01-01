import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CounterpartyDialog } from "./counterparty-dialog";
import { loadExpense } from "@/expenses/application/load-expenses";
import { createGuestClaimToken } from "@/groups/application/claim-guest";
import type { DebtRow } from "@/groups/domain/debts";
import type { GroupSnapshot } from "@/groups/domain/group";
import { useKeyStore } from "@/keys/application/keys-store";
import type { ExpenseDetail } from "@/ledger/domain/expense-record";
import type { Me } from "@/people/domain/person";
import { useAppStore } from "@/store/app-store";

vi.mock("react-hot-toast", () => ({ default: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/expenses/application/load-expenses", () => ({ loadExpense: vi.fn() }));
vi.mock("@/groups/application/claim-guest", () => ({
  createGuestClaimToken: vi.fn(),
  renewGuestClaimToken: vi.fn(() => new Promise(() => undefined)),
  revokeGuestClaimToken: vi.fn(),
}));

const me: Me = {
  id: "user-1",
  handle: "alice",
  name: "Alice Souza",
  avatarUrl: null,
  isBot: false,
  email: "alice@example.com",
  onboarded: true,
  notificationPreferences: {},
};

const row: DebtRow = {
  groupId: "g1",
  groupName: "Churras",
  isDm: false,
  counterpartyKind: "guest",
  counterpartyId: "guest-1",
  counterpartyName: "Lucas",
  counterpartyHandle: null,
  counterpartyAvatarUrl: null,
  counterpartyDeparted: false,
  amountCents: 302,
  direction: "owed",
};

function detail(claimLinkGeneration: number) {
  return {
    expense: { currentVersionNo: 1 },
    current: { title: "Churrasco" },
    participants: [
      { shareCents: 302, kind: "guest", guest: { id: "guest-1", displayName: "Lucas", claimLinkGeneration } },
    ],
  } as unknown as ExpenseDetail;
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  useAppStore.getState().reset();
  useKeyStore.setState({ status: "ready", groupEpochs: { g1: 1 } });
  useAppStore.setState({
    me,
    groups: {
      g1: {
        members: [],
        guests: [{ id: "guest-1", displayName: "Lucas", expenseId: "exp-1" }],
        formerGuests: [],
      } as unknown as GroupSnapshot,
    },
    expenseDetails: { "exp-1": detail(1) },
  });
});

describe("CounterpartyDialog invite", () => {
  it("keeps a link generated from Início once the bill is read again", async () => {
    vi.mocked(createGuestClaimToken).mockResolvedValue({
      token: "gst1_new",
      linkKey: "K".repeat(43),
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      sealedAt: { groupId: "g1", epoch: 1 },
      versionNo: 1,
    });
    vi.mocked(loadExpense)
      .mockResolvedValueOnce(undefined)
      .mockImplementation(async () => {
        useAppStore.setState({ expenseDetails: { "exp-1": detail(2) } });
      });
    const user = userEvent.setup();
    const anchor = document.body.appendChild(document.createElement("button"));
    render(
      <CounterpartyDialog
        row={row}
        meId={me.id}
        open
        anchor={anchor}
        onClose={vi.fn()}
        onPay={vi.fn()}
        onCollect={vi.fn()}
        onReceiveGuest={vi.fn()}
        onNudge={vi.fn()}
        nudgeState="idle"
      />,
    );

    await user.click(await screen.findByRole("button", { name: "Convidar" }));
    await user.click(await screen.findByRole("button", { name: "Gerar link" }));

    await waitFor(() => expect(loadExpense).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByRole("button", { name: "Copiar link" })).toBeEnabled());
    expect(screen.queryByRole("button", { name: "Gerar link" })).not.toBeInTheDocument();
  });
});
