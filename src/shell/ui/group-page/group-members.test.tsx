import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GroupMembers } from "./group-members";
import { loadExpense } from "@/expenses/application/load-expenses";
import { createGuestClaimToken } from "@/groups/application/claim-guest";
import type { GroupSnapshot } from "@/groups/domain/group";
import { useKeyStore } from "@/keys/application/keys-store";
import type { ExpenseDetail } from "@/ledger/domain/expense-record";
import type { Me } from "@/people/domain/person";
import { useAppStore } from "@/store/app-store";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("react-hot-toast", () => ({ default: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/expenses/application/load-expenses", () => ({ loadExpense: vi.fn() }));
vi.mock("@/groups/application/claim-guest", () => ({
  createGuestClaimToken: vi.fn(),
  renewGuestClaimToken: vi.fn(() => new Promise(() => undefined)),
  revokeGuestClaimToken: vi.fn(),
}));

const me: Me = {
  id: "user-me",
  handle: "me_user",
  name: "Eu Mesmo",
  avatarUrl: null,
  isBot: false,
  email: "me@example.com",
  onboarded: true,
  notificationPreferences: {},
};

const snapshot = {
  group: { id: "g1", kind: "group", name: "Viagem", creatorId: me.id },
  members: [],
  balances: [],
  guests: [
    { id: "guest-ana", displayName: "Ana", expenseId: "e1" },
    { id: "guest-gil", displayName: "Gil", expenseId: "e1" },
  ],
} as unknown as GroupSnapshot;

const detail = {
  expense: { currentVersionNo: 1 },
  current: { title: "Jantar" },
  participants: snapshot.guests.map(({ id, displayName }) => ({
    kind: "guest",
    shareCents: 500,
    guest: { id, displayName, claimLinkGeneration: 1 },
  })),
} as unknown as ExpenseDetail;

const more = (name: string) => screen.getByRole("button", { name: `Mais opções para ${name}` });

async function share(name: string) {
  await userEvent.click(more(name));
  await userEvent.click(await screen.findByRole("button", { name: "Compartilhar convite" }));
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  useAppStore.getState().reset();
  useAppStore.setState({ me, expenseDetails: { e1: detail } });
  useKeyStore.setState({ status: "ready", groupEpochs: { g1: 1 } });
  vi.mocked(loadExpense).mockResolvedValue(undefined);
});

describe("GroupMembers guest invite", () => {
  it("does not replace a guest's link before the person asks", async () => {
    vi.mocked(createGuestClaimToken).mockResolvedValue({
      token: "gst1_new",
      linkKey: "K".repeat(43),
      expiresAt: "2099-01-01T00:00:00.000Z",
      sealedAt: { groupId: "g1", epoch: 1 },
      versionNo: 1,
    });
    const user = userEvent.setup();
    render(<GroupMembers snapshot={snapshot} meId={me.id} onDepart={vi.fn()} onShowBalances={vi.fn()} />);

    await share("Gil");

    expect(await screen.findByRole("dialog", { name: "Convidar Gil" })).toHaveTextContent(
      "Se gerar outro, ele para de funcionar.",
    );
    expect(createGuestClaimToken).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Gerar link" }));
    expect(createGuestClaimToken).toHaveBeenCalledExactlyOnceWith({
      guestId: "guest-gil",
      groupId: "g1",
      onSend: expect.any(Function),
    });
    expect(await screen.findByRole("button", { name: "Copiar link" })).toBeEnabled();
  });

  it("holds the guest's menu while the bill is read", async () => {
    vi.mocked(loadExpense).mockReturnValueOnce(new Promise<never>(() => {}));
    render(<GroupMembers snapshot={snapshot} meId={me.id} onDepart={vi.fn()} onShowBalances={vi.fn()} />);

    await share("Gil");

    expect(more("Gil")).toHaveAttribute("aria-busy", "true");
    expect(more("Gil")).toBeDisabled();
    expect(more("Ana")).toBeEnabled();
  });

  it("opens only the guest asked for last", async () => {
    const ana = Promise.withResolvers<void>();
    const gil = Promise.withResolvers<void>();
    vi.mocked(loadExpense).mockReturnValueOnce(ana.promise).mockReturnValueOnce(gil.promise);
    render(<GroupMembers snapshot={snapshot} meId={me.id} onDepart={vi.fn()} onShowBalances={vi.fn()} />);

    await share("Ana");
    await share("Gil");
    await act(async () => ana.resolve());
    expect(screen.queryByRole("dialog", { name: "Convidar Ana" })).not.toBeInTheDocument();
    await act(async () => gil.resolve());

    await waitFor(() => expect(screen.getByRole("dialog", { name: "Convidar Gil" })).toBeInTheDocument());
  });
});
