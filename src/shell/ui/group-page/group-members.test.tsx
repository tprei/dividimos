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
vi.mock("@/groups/application/claim-guest", () => ({ createGuestClaimToken: vi.fn(), revokeGuestClaimToken: vi.fn() }));

const me: Me = {
  id: "user-me", handle: "me_user", name: "Eu Mesmo", avatarUrl: null, isBot: false,
  email: "me@example.com", onboarded: true, notificationPreferences: {},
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
    kind: "guest", shareCents: 500, guest: { id, displayName, claimedBy: null, claimLinkGeneration: 1 },
  })),
} as unknown as ExpenseDetail;

const share = (name: string) => screen.getByRole("button", { name: `Compartilhar convite de ${name}` });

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
    const user = userEvent.setup();
    render(<GroupMembers snapshot={snapshot} meId={me.id} onDepart={vi.fn()} />);

    await user.click(share("Gil"));

    expect(await screen.findByRole("dialog", { name: "Convidar Gil" })).toHaveTextContent("Se gerar outro, ele para de funcionar.");
    expect(createGuestClaimToken).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Gerar link" }));
    expect(createGuestClaimToken).toHaveBeenCalledExactlyOnceWith({ guestId: "guest-gil", groupId: "g1", onSend: expect.any(Function) });
  });

  it("shows Compartilhando… while the bill is read", async () => {
    vi.mocked(loadExpense).mockReturnValueOnce(new Promise<never>(() => {}));
    render(<GroupMembers snapshot={snapshot} meId={me.id} onDepart={vi.fn()} />);

    await userEvent.click(share("Gil"));

    expect(share("Gil")).toHaveTextContent("Compartilhando…");
    expect(share("Gil")).toBeDisabled();
  });

  it("opens only the guest asked for last", async () => {
    const ana = Promise.withResolvers<void>();
    const gil = Promise.withResolvers<void>();
    vi.mocked(loadExpense).mockReturnValueOnce(ana.promise).mockReturnValueOnce(gil.promise);
    render(<GroupMembers snapshot={snapshot} meId={me.id} onDepart={vi.fn()} />);

    await userEvent.click(share("Ana"));
    await userEvent.click(share("Gil"));
    await act(async () => ana.resolve());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await act(async () => gil.resolve());

    await waitFor(() => expect(screen.getByRole("dialog", { name: "Convidar Gil" })).toBeInTheDocument());
  });
});
