import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PersonProfile } from "./person-profile";
import { MONEY_READ_LABEL } from "@/groups/ui/money-read-state";
import { refreshGroup } from "@/groups/application/refresh-group";
import { refreshSharedSpending } from "@/groups/application/load-shared-spending";
import { useAppStore } from "@/store/app-store";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { GroupMember } from "@/groups/domain/group";
import type { LedgerReadStatus } from "@/ledger/domain/read-status";
import type { BalanceRow } from "@/ledger/domain/balances";
import type { Me } from "@/people/domain/person";

vi.mock("@/groups/application/refresh-group", () => ({
  refreshGroup: vi.fn(),
}));
vi.mock("@/groups/application/load-shared-spending", () => ({
  refreshSharedSpending: vi.fn(),
}));

vi.mock("react-hot-toast", () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/shared/device/haptics", () => ({
  haptics: { tap: vi.fn(), impact: vi.fn(), success: vi.fn(), error: vi.fn(), selectionChanged: vi.fn() },
}));

vi.mock("@/conversations/ui/report/report-content-action", () => ({ ReportContentAction: () => null }));
vi.mock("@/account/ui/profile/user-block-action", () => ({ UserBlockAction: () => null }));

const me: Me = {
  id: "user-1",
  handle: "alice",
  name: "Alice",
  avatarUrl: null,
  isBot: false,
  email: "alice@example.com",
  onboarded: true,
  notificationPreferences: {},
};

const CAROL = "user-2";
const READY: LedgerReadStatus = { kind: "ready", lastSeq: 1 };
const FAILED: LedgerReadStatus = { kind: "error", code: "network" };
const LOCKED: LedgerReadStatus = { kind: "locked", blockedAtSeq: 3 };

function member(groupId: string, userId: string, name: string): GroupMember {
  return {
    groupId,
    userId,
    status: "accepted",
    invitedBy: null,
    acceptedAt: "2026-01-02T00:00:00Z",
    user: { id: userId, handle: name.toLowerCase(), name, avatarUrl: null, isBot: false },
  };
}

function group(id: string, balances: BalanceRow[]): GroupSnapshot {
  return {
    group: {
      id,
      kind: "group",
      name: `Grupo ${id}`,
      creatorId: me.id,
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 1,
      createdAt: "2026-01-01T00:00:00Z",
    },
    dmState: "normal",
    dmCounterparty: null,
    members: [member(id, me.id, "Alice"), member(id, CAROL, "Carol Souza")],
    balances,
    guests: [],
    settlements: [],
    recentExpenses: [],
    expenseCount: 0,
    lastEventId: 0,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: "2026-01-02T00:00:00Z",
    pairwiseEdges: [],
    archivedAt: null,
    financialHistorySharedAt: null,
    formerGuests: [],
    formerMembers: [],
  };
}

/** g1 holds R$ 50,00 Carol owes; g2 is settled, so a partial read of g1 alone would show the full amount. */
function seed(ledgerRead: Record<string, LedgerReadStatus>) {
  useAppStore.setState({
    hydrated: true,
    me,
    groups: {
      g1: group("g1", [
        { kind: "user", participantId: me.id, netCents: 5000 },
        { kind: "user", participantId: CAROL, netCents: -5000 },
      ]),
      g2: group("g2", []),
    },
    groupOrder: ["g1", "g2"],
    ledgerRead,
  });
}

function renderProfile() {
  render(<PersonProfile userId={CAROL} onBack={vi.fn()} onMessage={vi.fn()} />);
  return within(screen.getByRole("region", { name: "Saldo" }));
}

beforeEach(() => {
  useAppStore.getState().reset();
  vi.clearAllMocks();
  vi.mocked(refreshGroup).mockResolvedValue(undefined);
  vi.mocked(refreshSharedSpending).mockResolvedValue(undefined);
});

describe("PersonProfile balance", () => {
  it("holds the balance while any shared group is loading, ahead of an error or a lock", () => {
    seed({ g1: READY });
    const balance = renderProfile();

    expect(balance.getByText(MONEY_READ_LABEL.loading)).toBeInTheDocument();
    expect(balance.queryByText("Vocês estão quites")).not.toBeInTheDocument();
    expect(balance.queryByText(/R\$/)).not.toBeInTheDocument();
    expect(balance.queryByText("Carol te deve")).not.toBeInTheDocument();

    act(() => {
      useAppStore.setState({ ledgerRead: { g1: FAILED } });
    });
    expect(balance.getByText(MONEY_READ_LABEL.loading)).toBeInTheDocument();

    act(() => {
      useAppStore.setState({ ledgerRead: { g1: LOCKED } });
    });
    expect(balance.getByText(MONEY_READ_LABEL.loading)).toBeInTheDocument();
    expect(balance.queryByText(/R\$/)).not.toBeInTheDocument();
  });

  it("never reads as settled before every shared group opens", () => {
    seed({});
    useAppStore.setState({ groups: { ...useAppStore.getState().groups, g1: group("g1", []) } });
    const balance = renderProfile();

    expect(balance.queryByText("Vocês estão quites")).not.toBeInTheDocument();

    act(() => {
      useAppStore.setState({ ledgerRead: { g1: READY, g2: READY } });
    });
    expect(balance.getByText("Vocês estão quites")).toBeInTheDocument();
  });

  it("offers a retry for the groups that failed, without an amount", async () => {
    seed({ g1: READY, g2: FAILED });
    const user = userEvent.setup();
    const balance = renderProfile();

    expect(balance.getByText(MONEY_READ_LABEL.error)).toBeInTheDocument();
    expect(balance.queryByText(/R\$/)).not.toBeInTheDocument();

    const answer = Promise.withResolvers<undefined>();
    vi.mocked(refreshGroup).mockReturnValue(answer.promise);
    await user.click(balance.getByRole("button", { name: "Tentar de novo" }));
    expect(balance.getByRole("button", { name: "Tentando…" })).toBeDisabled();
    await act(async () => answer.resolve(undefined));
    expect(refreshGroup).toHaveBeenCalledExactlyOnceWith("g2");
  });

  it("shows the net and each group's amount once every shared group is ready", () => {
    seed({ g1: READY, g2: LOCKED });
    const balance = renderProfile();

    expect(balance.getByText(MONEY_READ_LABEL.locked)).toBeInTheDocument();
    expect(balance.queryByText(/R\$/)).not.toBeInTheDocument();

    act(() => {
      useAppStore.setState({ ledgerRead: { g1: READY, g2: READY } });
    });
    expect(balance.getAllByText("Carol te deve")).toHaveLength(2);
    expect(balance.getAllByText(/R\$\s50,00/)).toHaveLength(2);
    expect(balance.getByText("Grupo g1")).toBeInTheDocument();
  });

  it("reads a cached paint as loading, never as a net or a settled balance", () => {
    seed({ g1: { kind: "stale", lastSeq: 1 }, g2: READY });
    const balance = renderProfile();

    expect(balance.getByText(MONEY_READ_LABEL.loading)).toBeInTheDocument();
    expect(balance.queryByText("Carol te deve")).not.toBeInTheDocument();
    expect(balance.queryByText(/R\$/)).not.toBeInTheDocument();
  });
});

describe("PersonProfile for a person the store does not know yet", () => {
  it("shows a loading skeleton, not the not-found message, while the bootstrap is loading", () => {
    useAppStore.setState({ me, bootstrapStatus: "loading" });
    render(<PersonProfile userId={CAROL} onBack={vi.fn()} onMessage={vi.fn()} />);

    expect(screen.getByRole("status", { name: "Carregando" })).toBeInTheDocument();
    expect(screen.queryByText("Não encontramos esse perfil.")).not.toBeInTheDocument();
  });

  it("says the profile was not found once the bootstrap is ready", () => {
    useAppStore.setState({ me, bootstrapStatus: "ready" });
    render(<PersonProfile userId={CAROL} onBack={vi.fn()} onMessage={vi.fn()} />);

    expect(screen.getByText("Não encontramos esse perfil.")).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Carregando" })).not.toBeInTheDocument();
  });

  it("says the profile was not found after a failed bootstrap instead of loading forever", () => {
    useAppStore.setState({ me, bootstrapStatus: "error" });
    render(<PersonProfile userId={CAROL} onBack={vi.fn()} onMessage={vi.fn()} />);

    expect(screen.getByText("Não encontramos esse perfil.")).toBeInTheDocument();
  });
});
