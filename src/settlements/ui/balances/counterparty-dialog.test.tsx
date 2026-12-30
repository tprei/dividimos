import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import toast from "react-hot-toast";
import { CounterpartyDialog } from "./counterparty-dialog";
import type { DebtRow } from "@/groups/domain/debts";
import { RequestError } from "@/shared/kernel/request-error";
import { loadExpense } from "@/expenses/application/load-expenses";
import { useAppStore } from "@/store/app-store";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { ExpenseDetail } from "@/ledger/domain/expense-record";
import type { Me } from "@/people/domain/person";

vi.mock("react-hot-toast", () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/expenses/application/load-expenses", () => ({
  loadExpense: vi.fn(),
}));

const inviteProps = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }));
vi.mock("@/expenses/ui/detail/guest-invite-dialog", () => ({
  GuestInviteDialog: (props: Record<string, unknown>) => {
    inviteProps.current = props;
    return <div data-testid="guest-invite-stub" />;
  },
}));

vi.mock("next/link", () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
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

const carol = { id: "user-2", handle: "carol", name: "Carol Souza", avatarUrl: null, isBot: false };

function snapshot(): GroupSnapshot {
  return {
    group: {
      id: "g1",
      kind: "group",
      name: "Thiago e lucas",
      creatorId: me.id,
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 1,
      createdAt: "2026-01-01T00:00:00Z",
    },
    dmState: "normal",
    dmCounterparty: null,
    members: [
      { groupId: "g1", userId: me.id, status: "accepted", invitedBy: null, acceptedAt: null, user: me },
      { groupId: "g1", userId: carol.id, status: "accepted", invitedBy: null, acceptedAt: null, user: carol },
    ],
    balances: [],
    guests: [{ id: "guest-1", displayName: "Lucas", expenseId: "exp-1" }],
    settlements: [],
    recentExpenses: [],
    expenseCount: 1,
    lastEventId: 0,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: "2026-09-01T00:00:00Z",
    pairwiseEdges: [],
    archivedAt: null,
    formerGuests: [],
    formerMembers: [],
    financialHistorySharedAt: null,
  };
}

function expenseDetail(): ExpenseDetail {
  return {
    expense: {
      id: "exp-1",
      groupId: "g1",
      creatorId: me.id,
      status: "active",
      currentVersionNo: 1,
      lastRecordedVersionNo: 1,
      occurredOn: "2026-09-01",
      createdAt: "2026-09-01T12:00:00Z",
      deletedAt: null,
      deletedBy: null,
    },
    current: {
      expenseId: "exp-1",
      versionNo: 1,
      authorId: me.id,
      createdAt: "2026-09-01T12:00:00Z",
      payload: { items: [], participants: [], shares: [], payers: [], itemAssignments: null },
      changeSummary: null,
      occurredOn: "2026-09-01",
      title: "Churrasco",
      merchantName: null,
      expenseType: "single_amount",
      totalCents: 1000,
      serviceFeeBasisPoints: 0,
      fixedFeeCents: 0,
      discountCents: 0,
    },
    versions: [],
    participants: [
      {
        participantIndex: 0,
        kind: "guest",
        shareCents: 302,
        paidCents: 0,
        user: null,
        guest: { id: "guest-1", displayName: "Lucas", claimedBy: null, claimLinkGeneration: 1 },
      },
    ],
    group: { id: "g1", name: "Thiago e lucas", kind: "group" },
  };
}

const guestRow: DebtRow = {
  groupId: "g1",
  groupName: "Thiago e lucas",
  isDm: false,
  counterpartyKind: "guest",
  counterpartyId: "guest-1",
  counterpartyName: "lucas",
  counterpartyHandle: null,
  counterpartyAvatarUrl: null,
  counterpartyDeparted: false,
  amountCents: 302,
  direction: "owed",
};

const userRow: DebtRow = {
  groupId: "g1",
  groupName: "Thiago e lucas",
  isDm: false,
  counterpartyKind: "user",
  counterpartyId: carol.id,
  counterpartyName: carol.name,
  counterpartyHandle: carol.handle,
  counterpartyAvatarUrl: null,
  counterpartyDeparted: false,
  amountCents: 500,
  direction: "owed",
};

function renderDialog(row: DebtRow, nudgeState: "idle" | "sending" | "sent" = "idle") {
  const user = userEvent.setup();
  const handlers = {
    onClose: vi.fn(),
    onPay: vi.fn(),
    onCollect: vi.fn(),
    onReceiveGuest: vi.fn(),
    onNudge: vi.fn(),
  };
  const { getByRole, rerender } = render(
    <>
      <button type="button">trigger</button>
    </>,
  );
  const anchor = getByRole("button", { name: "trigger" });
  rerender(
    <>
      <button type="button">trigger</button>
      <CounterpartyDialog
        row={row}
        meId={me.id}
        open
        anchor={anchor}
        onClose={handlers.onClose}
        onPay={handlers.onPay}
        onCollect={handlers.onCollect}
        onReceiveGuest={handlers.onReceiveGuest}
        onNudge={handlers.onNudge}
        nudgeState={nudgeState}
      />
    </>,
  );
  return { user, anchor, ...handlers };
}

describe("CounterpartyDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    inviteProps.current = null;
    useAppStore.getState().reset();
    useAppStore.setState({
      me,
      groups: { g1: snapshot() },
      ledgerRead: { g1: { kind: "ready", lastSeq: 1 } },
      expenseDetails: { "exp-1": expenseDetail() },
    });
    vi.mocked(loadExpense).mockResolvedValue(undefined);
  });

  it("exposes an invite action for a guest counterparty that opens the invite dialog", async () => {
    const { user } = renderDialog(guestRow);

    await user.click(screen.getByRole("button", { name: "Convidar" }));

    expect(loadExpense).toHaveBeenCalledWith("exp-1");
    await waitFor(() => expect(inviteProps.current).not.toBeNull());
    expect(inviteProps.current?.guest).toEqual({
      id: "guest-1",
      displayName: "Lucas",
      claimedBy: null,
      claimLinkGeneration: 1,
    });
    expect(inviteProps.current?.shareCents).toBe(302);
    expect(inviteProps.current?.expenseTitle).toBe("Churrasco");
    expect(inviteProps.current?.expenseId).toBe("exp-1");
  });

  it("shows Convidando… on the guest invite while the expense refreshes", async () => {
    const refresh = Promise.withResolvers<void>();
    vi.mocked(loadExpense).mockReturnValueOnce(refresh.promise);
    const { user } = renderDialog(guestRow);

    await user.click(screen.getByRole("button", { name: "Convidar" }));

    const inviting = screen.getByRole("button", { name: "Convidando…" });
    expect(inviting).toBeDisabled();
    expect(inviting).toHaveAttribute("aria-busy", "true");

    refresh.resolve();
    await waitFor(() => expect(inviteProps.current).not.toBeNull());
  });

  it("only offers a receipt while the guest has a live positive edge to me", async () => {
    const { user, onClose, onReceiveGuest } = renderDialog(guestRow);
    expect(screen.queryByRole("button", { name: "Recebi do convidado" })).not.toBeInTheDocument();

    act(() => {
      useAppStore.setState({
        groups: {
          g1: {
            ...snapshot(),
            balances: [
              { kind: "guest", participantId: guestRow.counterpartyId, netCents: -302 },
              { kind: "user", participantId: me.id, netCents: 302 },
            ],
          },
        },
      });
    });
    await user.click(await screen.findByRole("button", { name: "Recebi do convidado" }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(onReceiveGuest).toHaveBeenCalledExactlyOnceWith();
  });

  it("withdraws the receipt offer when the money read goes stale", async () => {
    renderDialog(guestRow);
    act(() => {
      useAppStore.setState({
        groups: {
          g1: {
            ...snapshot(),
            balances: [
              { kind: "guest", participantId: guestRow.counterpartyId, netCents: -302 },
              { kind: "user", participantId: me.id, netCents: 302 },
            ],
          },
        },
      });
    });
    expect(await screen.findByRole("button", { name: "Recebi do convidado" })).toBeInTheDocument();

    act(() => {
      useAppStore.setState({ ledgerRead: { g1: { kind: "stale", lastSeq: 1 } } });
    });
    expect(screen.queryByRole("button", { name: "Recebi do convidado" })).not.toBeInTheDocument();
  });

  it("does not expose an invite action for a registered counterparty", async () => {
    renderDialog(userRow);

    expect(screen.queryByRole("button", { name: "Convidar" })).not.toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Cobrar via Pix" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Lembrar" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Abrir conversa" })).toBeInTheDocument();
  });

  it("reports a reminder that already went out instead of inviting a retry", async () => {
    renderDialog(userRow, "sent");

    const remind = await screen.findByRole("button", { name: "Lembrete enviado" });
    expect(remind).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Lembrar" })).not.toBeInTheDocument();
  });

  it("closes the surface before handing off to the Pix presentation", async () => {
    const row = { ...userRow, direction: "owes" as const };
    const { user, onClose, onPay } = renderDialog(row);

    await user.click(await screen.findByRole("button", { name: "Pagar via Pix" }));

    expect(onPay).toHaveBeenCalledWith(row);
    expect(onClose).toHaveBeenCalled();
    expect(onClose.mock.invocationCallOrder[0]).toBeLessThan(onPay.mock.invocationCallOrder[0]);
  });

  it("an outside dismiss tap closes the surface without firing row actions", async () => {
    const { user, onClose, onPay, onCollect, onNudge } = renderDialog(userRow);

    await screen.findByRole("button", { name: "Cobrar via Pix" });
    const backdrop = document.querySelector('[data-slot="popover-backdrop"]');
    expect(backdrop).not.toBeNull();
    await user.click(backdrop as HTMLElement);

    expect(onClose).toHaveBeenCalled();
    expect(onPay).not.toHaveBeenCalled();
    expect(onCollect).not.toHaveBeenCalled();
    expect(onNudge).not.toHaveBeenCalled();
  });

  it("reports a failure to load the guest invite", async () => {
    vi.mocked(loadExpense).mockRejectedValueOnce(new RequestError("network"));
    const { user } = renderDialog(guestRow);

    await user.click(await screen.findByRole("button", { name: "Convidar" }));

    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(inviteProps.current).toBeNull();
  });
});
