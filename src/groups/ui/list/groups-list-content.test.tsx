import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GroupsListContent } from "./groups-list-content";
import { useAppStore } from "@/store/app-store";
import { useKeyStore } from "@/keys/application/keys-store";
import { MONEY_READ_LABEL, type PendingMoneyRead } from "@/groups/ui/money-read-state";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { LedgerReadStatus } from "@/ledger/domain/read-status";
import type { Me } from "@/people/domain/person";
import { RequestError } from "@/shared/kernel/request-error";

const routerMock = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  prefetch: vi.fn(),
  back: vi.fn(),
}));

const loadGroup = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => routerMock,
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/groups/application/answer-invitation", () => ({
  acceptInvitation: vi.fn(),
  declineInvitation: vi.fn(),
  readInvitationNetForConsent: vi.fn(),
}));
vi.mock("@/groups/application/archive-group", () => ({
  archiveGroup: vi.fn(),
  unarchiveGroup: vi.fn(),
}));
vi.mock("@/groups/application/create-group", () => ({
  createGroup: vi.fn(),
}));

vi.mock("@/groups/application/load-group", () => ({
  loadGroup: loadGroup,
}));

vi.mock("react-hot-toast", () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

import toast from "react-hot-toast";
import {
  acceptInvitation,
  declineInvitation,
  readInvitationNetForConsent,
} from "@/groups/application/answer-invitation";
import { createGroup } from "@/groups/application/create-group";
import { archiveGroup } from "@/groups/application/archive-group";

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

const READY: LedgerReadStatus = { kind: "ready", lastSeq: 1 };
const FAILED: LedgerReadStatus = { kind: "error", code: "network" };
const LOCKED: LedgerReadStatus = { kind: "locked", blockedAtSeq: 3 };

function member(
  userId: string,
  name: string,
  status: "invited" | "accepted",
  invitedBy: string | null = null,
  isBot = false,
) {
  return {
    groupId: "",
    userId,
    status,
    invitedBy,
    acceptedAt: null,
    user: { id: userId, handle: name.toLowerCase(), name, avatarUrl: null, isBot },
  };
}

function snapshot(
  groupId: string,
  overrides: {
    group?: Partial<GroupSnapshot["group"]>;
    members?: GroupSnapshot["members"];
    balances?: GroupSnapshot["balances"];
    unreadCount?: number;
    expenseCount?: number;
    recentExpenses?: GroupSnapshot["recentExpenses"];
    overview?: GroupSnapshot["overview"];
  } = {},
): GroupSnapshot {
  const base: GroupSnapshot = {
    group: {
      id: groupId,
      kind: "group",
      name: `Grupo ${groupId}`,
      creatorId: "user-2",
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 1,
      createdAt: "2026-01-01T00:00:00Z",
    },
    dmState: "normal",
    dmCounterparty: null,
    members: [],
    balances: [],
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
    formerGuests: [],
    formerMembers: [],
    financialHistorySharedAt: null,
  };
  return {
    ...base,
    ...overrides,
    members: (overrides.members ?? base.members).map((item) => ({
      ...item,
      groupId,
    })),
    group: { ...base.group, ...overrides.group },
  };
}

function seed(snapshots: GroupSnapshot[], hydrated = true) {
  const groups: Record<string, GroupSnapshot> = {};
  for (const item of snapshots) groups[item.group.id] = item;
  useAppStore.setState({
    hydrated,
    me,
    groups,
    groupOrder: snapshots.map((item) => item.group.id),
    ledgerRead: Object.fromEntries(snapshots.map((item) => [item.group.id, READY])),
  });
}

function owedTrip(): GroupSnapshot {
  return snapshot("g1", {
    group: { name: "Viagem" },
    members: [member("user-1", "Alice", "accepted"), member("user-2", "Carol", "accepted")],
    balances: [{ kind: "user", participantId: "user-1", netCents: 5000 }],
    expenseCount: 7,
  });
}

beforeEach(() => {
  useAppStore.getState().reset();
  useKeyStore.getState().reset();
  vi.clearAllMocks();
});

describe("GroupsListContent", () => {
  it("renders accepted members and the authoritative expense count", () => {
    seed([
      snapshot("g1", {
        group: { name: "Viagem" },
        members: [
          member("user-1", "Alice", "accepted"),
          member("user-2", "Carol", "accepted"),
          member("user-3", "Dave", "invited"),
        ],
        balances: [{ kind: "user", participantId: "user-1", netCents: 5000 }],
        expenseCount: 7,
        recentExpenses: [
          {
            id: "expense-1",
            groupId: "g1",
            creatorId: "user-1",
            status: "active",
            occurredOn: "2026-01-01",
            createdAt: "2026-01-01T00:00:00Z",
            versionNo: 1,
            title: "Jantar",
            merchantName: null,
            expenseType: "single_amount",
            totalCents: 1000,
            myShareCents: 500,
            myPaidCents: 1000,
            participantCount: 2,
          },
        ],
      }),
    ]);

    render(<GroupsListContent />);

    expect(screen.getByText("Viagem")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Viagem/ })).toHaveTextContent("2 pessoas");
    expect(screen.getByRole("link", { name: /Viagem/ })).toHaveAttribute(
      "href",
      "/app/groups/g1",
    );
  });

  it("shows a locked group without its balance or expense count", () => {
    seed([
      snapshot("g1", {
        group: { name: "Grupo" },
        members: [member("user-1", "Alice", "accepted"), member("user-2", "Carol", "accepted")],
        expenseCount: 7,
      }),
    ]);
    useKeyStore.setState({ lockedGroupIds: ["g1"] });

    render(<GroupsListContent />);

    expect(screen.getByRole("link", { name: "Grupo com Carol Acesso pendente 2 pessoas" })).toBeInTheDocument();
    expect(screen.getByText("GR")).toBeVisible();
    expect(screen.getByText("Acesso pendente")).toBeVisible();
    expect(screen.getByText("2 pessoas")).toBeInTheDocument();
    expect(screen.queryByText(/\d+ contas?/)).not.toBeInTheDocument();
  });

  it("shortens a locked group's member names past three people", () => {
    seed([
      snapshot("g1", {
        group: { name: "Grupo" },
        members: [
          member("user-1", "Alice", "accepted"),
          member("user-2", "Bia", "accepted"),
          member("user-3", "Rafa", "accepted"),
          member("user-4", "Caio", "accepted"),
          member("user-5", "Duda", "accepted"),
        ],
      }),
    ]);
    useKeyStore.setState({ lockedGroupIds: ["g1"] });

    render(<GroupsListContent />);

    expect(screen.getByText("Grupo com Bia, Rafa e mais 2")).toBeInTheDocument();
  });

  it.each<[PendingMoneyRead, Record<string, LedgerReadStatus>]>([
    ["loading", {}],
    ["error", { g1: FAILED }],
    ["locked", { g1: LOCKED }],
  ])("keeps the balance and bill count out of a row whose money is %s", (kind, ledgerRead) => {
    seed([owedTrip()]);
    useAppStore.setState({ ledgerRead });

    render(<GroupsListContent />);

    const row = screen.getByRole("link", { name: /Viagem/ });
    expect(within(row).getByText(MONEY_READ_LABEL[kind])).toBeInTheDocument();
    expect(row).toHaveTextContent("2 pessoas");
    expect(row).not.toHaveTextContent(/\d+ contas?|R\$|em dia/);
    expect(within(row).queryByRole("button")).not.toBeInTheDocument();
  });

  it("shows a row's balance in place once its money is ready", () => {
    seed([owedTrip()]);
    useAppStore.setState({ ledgerRead: {} });
    render(<GroupsListContent />);
    expect(screen.queryByLabelText(/a receber R\$\s*50,00/)).not.toBeInTheDocument();

    act(() => {
      useAppStore.setState({ ledgerRead: { g1: READY } });
    });

    expect(screen.getByLabelText(/a receber R\$\s*50,00/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Viagem/ })).toHaveTextContent("2 pessoas");
  });

  it("renders the authoritative group avatar in the list", () => {
    seed([
      snapshot("g1", {
        group: { name: "Viagem" },
        members: [member("user-1", "Alice", "accepted")],
        overview: { avatar: { kind: "emoji", emoji: "🍕" }, spending: null },
      }),
    ]);

    render(<GroupsListContent />);

    expect(screen.getByText("🍕")).toBeVisible();
  });

  it("distinguishes receivable and settled balances without relying on color", () => {
    seed([
      snapshot("g1", {
        members: [member("user-1", "Alice", "accepted")],
        balances: [{ kind: "user", participantId: "user-1", netCents: 5000 }],
      }),
      snapshot("g2", {
        group: { name: "Sem saldo" },
        members: [member("user-1", "Alice", "accepted")],
      }),
    ]);

    render(<GroupsListContent />);

    expect(screen.getByLabelText(/a receber R\$\s*50,00/)).toBeInTheDocument();
    const settled = screen.getByRole("link", { name: /Sem saldo/ });
    expect(settled).toHaveTextContent("em dia");
    expect(settled).not.toHaveTextContent(/R\$/);
  });

  it("marks a group of bots and leaves a human group alone", () => {
    seed([
      snapshot("g1", {
        group: { name: "Bots da casa" },
        members: [
          member("user-1", "Alice", "accepted"),
          member("bot-1", "Ana", "accepted", null, true),
        ],
      }),
      snapshot("g2", {
        group: { name: "Viagem" },
        members: [
          member("user-1", "Alice", "accepted"),
          member("user-9", "Bruno", "accepted"),
        ],
      }),
    ]);

    render(<GroupsListContent />);

    expect(screen.getByRole("link", { name: /Bots da casa/ }).querySelector('[aria-label="Grupo de bots"]')).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Viagem/ }).querySelector('[aria-label="Grupo de bots"]')).not.toBeInTheDocument();
  });

  it("identifies a payable balance without relying on color", () => {
    seed([
      snapshot("g1", {
        members: [member("user-1", "Alice", "accepted")],
        balances: [{ kind: "user", participantId: "user-1", netCents: -2500 }],
      }),
    ]);

    render(<GroupsListContent />);

    const payable = screen.getByLabelText(/a pagar R\$\s*25,00/);
    expect(payable).toHaveClass("text-destructive-text");
    expect(payable).not.toHaveTextContent("−");
  });

  it("excludes DMs and groups where the viewer is not accepted", () => {
    seed([
      snapshot("dm1", {
        group: { kind: "dm", name: "Conversa direta" },
        members: [member("user-1", "Alice", "accepted")],
      }),
      snapshot("pending", {
        group: { name: "Ainda não" },
        members: [
          member("user-1", "Alice", "invited", "user-2"),
          member("user-2", "Carol", "accepted"),
        ],
      }),
      snapshot("joined", {
        group: { name: "Grupo aceito" },
        members: [member("user-1", "Alice", "accepted")],
      }),
    ]);

    render(<GroupsListContent />);

    expect(screen.queryByRole("link", { name: /Conversa direta/ })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Ainda não/ })).toHaveTextContent("Convite de Carol");
    expect(screen.getByRole("link", { name: /Grupo aceito/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Aceitar convite para Ainda não" })).toBeInTheDocument();
  });

  it("keeps an invited DM out of the invitations section", () => {
    seed([
      snapshot("dm1", {
        group: {
          kind: "dm",
          name: "",
          creatorId: "user-2",
          dmUserA: "user-1",
          dmUserB: "user-2",
        },
        members: [
          member("user-1", "Alice", "invited", "user-2"),
          member("user-2", "Carol Souza", "accepted"),
        ],
      }),
    ]);

    render(<GroupsListContent />);

    expect(screen.queryByRole("button", { name: /^Aceitar convite/ })).not.toBeInTheDocument();
    expect(screen.queryByText("Carol Souza")).not.toBeInTheDocument();
    expect(screen.getByText("Nenhum grupo ainda")).toBeInTheDocument();
  });

  it("removes an invitation only after the accepted snapshot lands", async () => {
    const invitedSnapshot = snapshot("g2", {
      group: { name: "Casa nova" },
      members: [
        member("user-1", "Alice", "invited", "user-2"),
        member("user-2", "Carol", "accepted"),
      ],
    });
    const acceptedSnapshot = snapshot("g2", {
      group: { name: "Casa nova", ledgerVersion: 2 },
      members: [
        member("user-1", "Alice", "accepted"),
        member("user-2", "Carol", "accepted"),
      ],
    });
    seed([invitedSnapshot]);

    let resolveAccept!: () => void;
    const acceptPromise = new Promise<{ groupId: string; ledgerVersion: number; eventId: number }>((resolve) => {
      resolveAccept = () => {
        useAppStore.getState().applyLedgerProjection({
          snapshot: acceptedSnapshot,
          status: READY,
          health: {},
        });
        resolve({ groupId: "g2", ledgerVersion: 2, eventId: 1 });
      };
    });
    vi.mocked(acceptInvitation).mockReturnValueOnce(acceptPromise);

    render(<GroupsListContent />);

    await userEvent.click(
      screen.getByRole("button", { name: "Aceitar convite para Casa nova" }),
    );
    await waitFor(() => {
      expect(acceptInvitation).toHaveBeenCalledWith("g2");
    });
    expect(screen.getByRole("button", { name: "Aceitar convite para Casa nova" })).toHaveTextContent("Aceitando…");
    expect(loadGroup).not.toHaveBeenCalled();

    await act(async () => {
      resolveAccept();
      await acceptPromise;
    });

    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Aceitar convite para Casa nova" })).not.toBeInTheDocument();
    });
    expect(screen.getByRole("link", { name: /Casa nova/ })).toBeInTheDocument();
  });

  it("keeps a failed invitation visible and shows the error toast", async () => {
    seed([
      snapshot("g2", {
        group: { name: "Casa nova" },
        members: [
          member("user-1", "Alice", "invited", "user-2"),
          member("user-2", "Carol", "accepted"),
        ],
      }),
    ]);
    vi.mocked(acceptInvitation).mockRejectedValueOnce(new RequestError("network"));

    render(<GroupsListContent />);

    await userEvent.click(
      screen.getByRole("button", { name: "Aceitar convite para Casa nova" }),
    );

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(expect.any(String));
    });
    expect(screen.getByRole("button", { name: "Aceitar convite para Casa nova" })).toBeInTheDocument();
    expect(loadGroup).not.toHaveBeenCalled();
  });

  it("names the group before declining a settled invitation", async () => {
    seed([
      snapshot("g2", {
        group: { name: "Casa nova" },
        members: [
          member("user-1", "Alice", "invited", "user-2"),
          member("user-2", "Carol", "accepted"),
        ],
      }),
    ]);
    vi.mocked(readInvitationNetForConsent).mockResolvedValueOnce(0);
    vi.mocked(declineInvitation).mockResolvedValue({
      groupId: "g2",
      ledgerVersion: 1,
      eventId: 1,
    });

    render(<GroupsListContent />);
    await userEvent.click(
      screen.getByRole("button", { name: "Recusar convite para Casa nova" }),
    );
    const question = await screen.findByRole("alertdialog", { name: "Recusar o convite pra Casa nova?" });
    expect(declineInvitation).not.toHaveBeenCalled();
    await userEvent.click(within(question).getByRole("button", { name: "Recusar convite" }));

    await waitFor(() => {
      expect(declineInvitation).toHaveBeenCalledWith("g2");
    });
    expect(toast.success).toHaveBeenCalledWith("Convite recusado");
  });

  it("shows Recusando… in the question while the invitation is declined", async () => {
    seed([
      snapshot("g2", {
        group: { name: "Casa nova" },
        members: [
          member("user-1", "Alice", "invited", "user-2"),
          member("user-2", "Carol", "accepted"),
        ],
      }),
    ]);
    vi.mocked(readInvitationNetForConsent).mockResolvedValueOnce(0);
    vi.mocked(declineInvitation).mockReturnValueOnce(new Promise<never>(() => {}));

    render(<GroupsListContent />);
    await userEvent.click(
      screen.getByRole("button", { name: "Recusar convite para Casa nova" }),
    );

    const question = await screen.findByRole("alertdialog");
    await userEvent.click(within(question).getByRole("button", { name: "Recusar convite" }));

    const decline = await within(question).findByRole("button", { name: "Recusando…" });
    expect(decline).toHaveAttribute("aria-disabled", "true");
    expect(decline).toHaveAttribute("aria-busy", "true");
  });

  it.each([
    [300, "Você tem saldo em aberto aqui."],
    [null, "Não deu pra conferir se você tem saldo em aberto aqui."],
  ])("warns before declining with preview %s and commits only after confirmation", async (net, warning) => {
    seed([
      snapshot("g2", {
        group: { name: "Casa nova" },
        members: [
          member("user-1", "Alice", "invited", "user-2"),
          member("user-2", "Carol", "accepted"),
        ],
      }),
    ]);
    vi.mocked(readInvitationNetForConsent).mockResolvedValueOnce(net);
    vi.mocked(declineInvitation).mockResolvedValue({
      groupId: "g2",
      ledgerVersion: 1,
      eventId: 1,
    });

    render(<GroupsListContent />);
    expect(screen.queryByText(warning, { exact: false })).toBeNull();
    await userEvent.click(
      screen.getByRole("button", { name: "Recusar convite para Casa nova" }),
    );
    expect(await screen.findByText(warning, { exact: false })).toBeInTheDocument();
    expect(declineInvitation).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Recusar convite" }));

    await waitFor(() => {
      expect(declineInvitation).toHaveBeenCalledWith("g2");
    });
    expect(toast.success).toHaveBeenCalledWith("Convite recusado");
  });

  it("keeps the invitation when the decline warning is cancelled", async () => {
    seed([
      snapshot("g2", {
        group: { name: "Casa nova" },
        members: [
          member("user-1", "Alice", "invited", "user-2"),
          member("user-2", "Carol", "accepted"),
        ],
      }),
    ]);
    vi.mocked(readInvitationNetForConsent).mockResolvedValueOnce(-250);

    render(<GroupsListContent />);
    await userEvent.click(
      screen.getByRole("button", { name: "Recusar convite para Casa nova" }),
    );
    await userEvent.click(await screen.findByRole("button", { name: "Cancelar" }));

    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });
    expect(declineInvitation).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Aceitar convite para Casa nova" })).toBeInTheDocument();
  });

  it("creates a group and navigates to its detail", async () => {
    seed([
      snapshot("g1", {
        members: [member("user-1", "Alice", "accepted")],
      }),
    ]);
    vi.mocked(createGroup).mockResolvedValue({
      groupId: "g-new",
      ledgerVersion: 1,
      eventId: null,
    });

    render(<GroupsListContent />);

    await userEvent.click(screen.getByRole("button", { name: "Novo grupo" }));
    await userEvent.type(
      screen.getByRole("textbox", { name: "Nome do grupo" }),
      "Viagem pra praia",
    );
    await userEvent.click(screen.getByRole("button", { name: "Criar grupo" }));

    await waitFor(() => {
      expect(createGroup).toHaveBeenCalledWith("Viagem pra praia", expect.any(String));
      expect(routerMock.push).toHaveBeenCalledWith("/app/groups/g-new");
      expect(useKeyStore.getState().backupOfferGroupId).toBe("g-new");
    });
  });

  it("shows Criando… on the create button while the group is being made", async () => {
    seed([
      snapshot("g1", {
        members: [member("user-1", "Alice", "accepted")],
      }),
    ]);
    vi.mocked(createGroup).mockReturnValueOnce(new Promise<never>(() => {}));

    render(<GroupsListContent />);

    await userEvent.click(screen.getByRole("button", { name: "Novo grupo" }));
    await userEvent.type(
      screen.getByRole("textbox", { name: "Nome do grupo" }),
      "Viagem pra praia",
    );
    await userEvent.click(screen.getByRole("button", { name: "Criar grupo" }));

    expect(await screen.findByRole("button", { name: "Criando…" })).toBeDisabled();
    expect(routerMock.push).not.toHaveBeenCalled();
  });

  it("shows the working mark on the group row while it is archived", async () => {
    seed([
      snapshot("g1", {
        members: [member("user-1", "Alice", "accepted")],
      }),
    ]);
    vi.mocked(archiveGroup).mockReturnValueOnce(new Promise<never>(() => {}));

    render(<GroupsListContent />);

    await userEvent.click(screen.getByRole("button", { name: "Mostrar ações" }));
    fireEvent.click(screen.getByRole("button", { name: "Arquivar" }));

    await waitFor(() => {
      expect(archiveGroup).toHaveBeenCalledWith("g1");
    });
    const row = screen.getByRole("link", { name: /Grupo g1/ });
    expect(row.querySelector('[data-slot="brand-mark"]')).toHaveAttribute("data-state", "working");
  });

  it("shows an error when creation fails", async () => {
    seed([
      snapshot("g1", {
        members: [member("user-1", "Alice", "accepted")],
      }),
    ]);
    vi.mocked(createGroup).mockRejectedValueOnce(new RequestError("invalid_name"));

    render(<GroupsListContent />);

    await userEvent.click(screen.getByRole("button", { name: "Novo grupo" }));
    await userEvent.type(
      screen.getByRole("textbox", { name: "Nome do grupo" }),
      "X",
    );
    await userEvent.click(screen.getByRole("button", { name: "Criar grupo" }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        "O nome precisa ter de 1 a 80 caracteres.",
      );
      expect(useKeyStore.getState().backupOfferGroupId).toBeNull();
    });
  });

  it("shows a skeleton before hydration", () => {
    seed([snapshot("g1", { group: { name: "Viagem" } })], false);

    render(<GroupsListContent />);

    expect(screen.queryByText("Viagem")).not.toBeInTheDocument();
  });

  it("shows the empty state with no groups and no invitations", () => {
    seed([]);

    render(<GroupsListContent />);

    expect(screen.getByText("Nenhum grupo ainda")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Criar grupo" })).toBeInTheDocument();
  });
});
