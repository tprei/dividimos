import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GroupMembersSection } from "./group-members-section";
import { InviteByHandlePanel } from "@/groups/ui/invite/group-invite-panel";
import toast from "react-hot-toast";
import type { GroupSnapshot, GroupMember } from "@/groups/domain/group";
import type { UserProfileWithKey } from "@/people/domain/account-key";
import type { Me } from "@/people/domain/person";
import { useAppStore } from "@/store/app-store";
import { RequestError } from "@/shared/kernel/request-error";
import { findPersonByHandle } from "@/groups/application/find-person";
import { archiveGroup, unarchiveGroup } from "@/groups/application/archive-group";
import { deleteGroup } from "@/groups/application/delete-group";
import { removeMember } from "@/groups/application/remove-member";
import { leaveGroup } from "@/groups/application/leave-group";
import { inviteMember } from "@/groups/application/invite-member";

const routerMock = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  prefetch: vi.fn(),
  back: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => routerMock,
}));

vi.mock("qrcode", () => ({
  default: { toCanvas: vi.fn() },
}));

vi.mock("react-hot-toast", () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/groups/application/find-person", () => ({
  findPersonByHandle: vi.fn(),
}));
vi.mock("@/groups/application/archive-group", () => ({
  archiveGroup: vi.fn(),
  unarchiveGroup: vi.fn(),
}));
vi.mock("@/groups/application/delete-group", () => ({
  deleteGroup: vi.fn(),
}));
vi.mock("@/groups/application/remove-member", () => ({
  removeMember: vi.fn(),
}));
vi.mock("@/groups/application/leave-group", () => ({
  leaveGroup: vi.fn(),
}));
vi.mock("@/groups/application/invite-member", () => ({
  inviteMember: vi.fn(),
}));


const groupId = "g1";
const meId = "user-me";
const creatorId = "user-creator";

function member(
  userId: string,
  name: string,
  status: GroupMember["status"] = "accepted",
): GroupMember {
  return {
    groupId,
    userId,
    status,
    invitedBy: null,
    acceptedAt: null,
    user: { id: userId, handle: name.toLowerCase(), name, avatarUrl: null, isBot: false },
  };
}

function snapshot(overrides: Partial<GroupSnapshot> = {}): GroupSnapshot {
  return {
    group: {
      id: groupId,
      kind: "group",
      name: "Viagem",
      creatorId,
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 1,
      createdAt: "2026-01-01T00:00:00Z",
    },
    dmState: "normal",
    dmCounterparty: null,
    members: [
      member(creatorId, "Carol Criadora"),
      member(meId, "Eu Mesmo"),
      member("user-3", "Dave Convidado", "invited"),
    ],
    balances: [],
    guests: [{ id: "guest-1", displayName: "Bruno", expenseId: "e1" }],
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
    ...overrides,
  };
}

const ME: Me = {
  id: meId,
  handle: "me_user",
  name: "Eu Mesmo",
  avatarUrl: null,
  isBot: false,
  email: "me@example.com",
  onboarded: true,
  notificationPreferences: { expenses: true, settlements: true, nudges: true },
};

beforeEach(() => {
  vi.clearAllMocks();
  useAppStore.setState({ me: ME });
});

async function askToRemove(name: string) {
  await userEvent.click(screen.getByRole("button", { name: `Mais opções para ${name}` }));
  await userEvent.click(await screen.findByRole("button", { name: "Remover do grupo" }));
}

describe("GroupMembersSection", () => {
  it("renders members with status chips for self, creator and guests", () => {
    render(
      <GroupMembersSection
        issuingGuestId={null}
        onShareGuest={vi.fn()}
        snapshot={snapshot()}
        meId={meId}
        onDepart={vi.fn()} onShowBalances={vi.fn()}
      />,
    );

    expect(screen.getByText("Carol Criadora")).toBeInTheDocument();
    expect(screen.getByText("Criador")).toBeInTheDocument();
    expect(screen.getByText("Você")).toBeInTheDocument();
    expect(screen.getByText("Dave Convidado")).toBeInTheDocument();
    expect(screen.getByText("Pendente")).toBeInTheDocument();
    expect(screen.getByText("Bruno")).toBeInTheDocument();
    expect(screen.getByText("Convidado")).toBeInTheDocument();
  });

  it("shows Leave group and not Delete for a non-creator member", () => {
    render(
      <GroupMembersSection
        settingsOnly
        snapshot={snapshot()}
        meId={meId}
        onDepart={vi.fn()} onShowBalances={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: /Sair do grupo/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Excluir grupo/ })).not.toBeInTheDocument();
  });

  it("only offers member removal to the creator in the member list", () => {
    render(
      <GroupMembersSection
        issuingGuestId={null}
        onShareGuest={vi.fn()}
        snapshot={snapshot()}
        meId={creatorId}
        onDepart={vi.fn()} onShowBalances={vi.fn()}
      />,
    );

    expect(screen.queryByRole("button", { name: /Excluir grupo/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Sair do grupo/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mais opções para Eu Mesmo" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mais opções para Carol Criadora" })).not.toBeInTheDocument();
  });

  it("offers a plain member nothing but the guest's invite", () => {
    render(<GroupMembersSection issuingGuestId={null} onShareGuest={vi.fn()} snapshot={snapshot()} meId={meId} onDepart={vi.fn()} onShowBalances={vi.fn()} />);

    expect(screen.getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual(["Mais opções para Bruno"]);
  });

  it("puts you first, then who created the group, then the others and the guests", () => {
    render(<GroupMembersSection issuingGuestId={null} onShareGuest={vi.fn()} snapshot={snapshot()} meId={meId} onDepart={vi.fn()} onShowBalances={vi.fn()} />);

    const names = ["Eu Mesmo", "Carol Criadora", "Dave Convidado", "Bruno"].map((name) => screen.getByTitle(name));
    for (const [index, name] of names.slice(1).entries()) {
      expect(names[index].compareDocumentPosition(name)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    }
  });

  it("keeps the creator's self identity alongside their role", () => {
    render(<GroupMembersSection issuingGuestId={null} onShareGuest={vi.fn()} snapshot={snapshot()} meId={creatorId} onDepart={vi.fn()} onShowBalances={vi.fn()} />);
    const name = screen.getByText("Carol Criadora");
    expect(name.closest("div")).toHaveTextContent("Você");
    expect(name.closest("div")).toHaveTextContent("Criador");
  });

  it("lets the creator remove a member after confirming", async () => {
    vi.mocked(removeMember).mockResolvedValue({
      groupId,
      ledgerVersion: 2,
      eventId: 1,
    });

    render(
      <GroupMembersSection
        issuingGuestId={null}
        onShareGuest={vi.fn()}
        snapshot={snapshot()}
        meId={creatorId}
        onDepart={vi.fn()} onShowBalances={vi.fn()}
      />,
    );

    await askToRemove("Eu Mesmo");
    expect(screen.getByRole("alertdialog", { name: "Remover Eu Mesmo do grupo?" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Remover" }));

    await waitFor(() => {
      expect(removeMember).toHaveBeenCalledWith(groupId, meId);
    });
  });

  it("cancels an invitation nobody answered", async () => {
    vi.mocked(removeMember).mockResolvedValue({ groupId, ledgerVersion: 2, eventId: 1 });
    render(<GroupMembersSection issuingGuestId={null} onShareGuest={vi.fn()} snapshot={snapshot()} meId={creatorId} onDepart={vi.fn()} onShowBalances={vi.fn()} />);

    await userEvent.click(screen.getByRole("button", { name: "Mais opções para Dave Convidado" }));
    await userEvent.click(await screen.findByRole("button", { name: "Cancelar convite" }));
    const question = within(await screen.findByRole("alertdialog", { name: "Cancelar o convite de Dave Convidado?" }));
    await userEvent.click(question.getByRole("button", { name: "Cancelar convite" }));

    await waitFor(() => expect(removeMember).toHaveBeenCalledWith(groupId, "user-3"));
  });

  it("lets a member leave the group and calls onDepart", async () => {
    vi.mocked(leaveGroup).mockResolvedValue({
      groupId,
      ledgerVersion: 2,
      eventId: 1,
    });
    const onDepart = vi.fn();

    render(
      <GroupMembersSection
        settingsOnly
        snapshot={snapshot()}
        meId={meId}
        onDepart={onDepart} onShowBalances={vi.fn()}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: /Sair do grupo/ }));
    const question = within(await screen.findByRole("alertdialog", { name: "Sair de Viagem?" }));
    expect(leaveGroup).not.toHaveBeenCalled();

    await userEvent.click(question.getByRole("button", { name: "Sair do grupo" }));

    await waitFor(() => {
      expect(leaveGroup).toHaveBeenCalledWith(groupId);
      expect(onDepart).toHaveBeenCalled();
      expect(routerMock.replace).toHaveBeenCalledWith("/app/groups");
    });
  });

  it("reads the departure budget refusal out in the question and stays in the group", async () => {
    vi.mocked(leaveGroup).mockRejectedValueOnce(new RequestError("departure_rate_limited"));
    const onDepart = vi.fn();

    render(<GroupMembersSection settingsOnly snapshot={snapshot()} meId={meId} onDepart={onDepart} onShowBalances={vi.fn()} />);

    await userEvent.click(screen.getByRole("button", { name: /Sair do grupo/ }));
    const question = within(await screen.findByRole("alertdialog"));
    await userEvent.click(question.getByRole("button", { name: "Sair do grupo" }));

    expect(await question.findByRole("alert")).toHaveTextContent(
      "Você saiu ou removeu pessoas de muitos grupos hoje. Tente mais tarde.",
    );
    expect(onDepart).not.toHaveBeenCalled();
    expect(routerMock.replace).not.toHaveBeenCalled();
  });

  it("warns before leaving or removing someone whose balance is still open", async () => {
    const unsettled = snapshot({
      balances: [
        { kind: "user", participantId: creatorId, netCents: 500 },
        { kind: "user", participantId: meId, netCents: -500 },
      ],
    });
    const { unmount } = render(
      <GroupMembersSection settingsOnly snapshot={unsettled} meId={meId} onDepart={vi.fn()} onShowBalances={vi.fn()} />,
    );
    await userEvent.click(screen.getByRole("button", { name: /Sair do grupo/ }));
    expect(await screen.findByRole("alertdialog", { name: "Você ainda tem saldo no grupo" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ver saldos" })).toBeInTheDocument();
    expect(leaveGroup).not.toHaveBeenCalled();
    unmount();

    const onShowBalances = vi.fn();
    render(<GroupMembersSection issuingGuestId={null} onShareGuest={vi.fn()} snapshot={unsettled} meId={creatorId} onDepart={vi.fn()} onShowBalances={onShowBalances} />);
    await askToRemove("Eu Mesmo");
    expect(await screen.findByRole("alertdialog", { name: "Eu Mesmo ainda tem saldo no grupo" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remover" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Ver saldos" }));
    await waitFor(() => expect(onShowBalances).toHaveBeenCalledOnce());
    expect(removeMember).not.toHaveBeenCalled();
  });

  it("lets the creator delete the group", async () => {
    vi.mocked(deleteGroup).mockResolvedValue(undefined);
    const onDepart = vi.fn();

    render(
      <GroupMembersSection
        settingsOnly
        snapshot={snapshot()}
        meId={creatorId}
        onDepart={onDepart} onShowBalances={vi.fn()}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: /Excluir grupo/ }));
    const question = within(await screen.findByRole("alertdialog", { name: "Excluir Viagem?" }));
    expect(deleteGroup).not.toHaveBeenCalled();

    await userEvent.click(question.getByRole("button", { name: "Excluir grupo" }));

    await waitFor(() => {
      expect(deleteGroup).toHaveBeenCalledWith(groupId);
      expect(onDepart).toHaveBeenCalled();
      expect(routerMock.replace).toHaveBeenCalledWith("/app/groups");
    });
  });

  it("hides Excluir grupo from the creator once financial history is shared", () => {
    render(
      <GroupMembersSection
        settingsOnly
        snapshot={snapshot({ financialHistorySharedAt: "2026-01-05T00:00:00Z" })}
        meId={creatorId}
        onDepart={vi.fn()} onShowBalances={vi.fn()}
      />,
    );

    expect(screen.queryByRole("button", { name: /Excluir grupo/ })).not.toBeInTheDocument();
  });

  it("keeps Excluir grupo available to the creator while financial history is unshared", () => {
    render(
      <GroupMembersSection
        settingsOnly
        snapshot={snapshot()}
        meId={creatorId}
        onDepart={vi.fn()} onShowBalances={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: /Excluir grupo/ })).toBeInTheDocument();
  });

  it("offers Arquivar grupo at zero balance and archives through the mutation", async () => {
    vi.mocked(archiveGroup).mockResolvedValue(undefined);

    render(
      <GroupMembersSection
        settingsOnly
        snapshot={snapshot()}
        meId={meId}
        onDepart={vi.fn()} onShowBalances={vi.fn()}
      />,
    );

    const archive = screen.getByRole("button", { name: "Arquivar grupo" });
    expect(archive).toBeEnabled();

    await userEvent.click(archive);

    await waitFor(() => {
      expect(archiveGroup).toHaveBeenCalledTimes(1);
      expect(archiveGroup).toHaveBeenCalledWith(groupId);
    });
    expect(unarchiveGroup).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledWith("Grupo arquivado");
  });

  it("shows Arquivando… on the archive button while the archive is being saved", async () => {
    vi.mocked(archiveGroup).mockReturnValueOnce(new Promise<never>(() => {}));

    render(
      <GroupMembersSection
        settingsOnly
        snapshot={snapshot()}
        meId={meId}
        onDepart={vi.fn()} onShowBalances={vi.fn()}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Arquivar grupo" }));

    const archiving = await screen.findByRole("button", { name: "Arquivando…" });
    expect(archiving).toBeDisabled();
    expect(archiveGroup).toHaveBeenCalledWith(groupId);
  });

  it("blocks Arquivar grupo with the outstanding balance reason", async () => {
    render(
      <GroupMembersSection
        settingsOnly
        snapshot={snapshot({
          balances: [{ kind: "user", participantId: meId, netCents: -4143 }],
        })}
        meId={meId}
        onDepart={vi.fn()} onShowBalances={vi.fn()}
      />,
    );

    const archive = screen.getByRole("button", { name: "Arquivar grupo" });
    expect(archive).toBeDisabled();
    expect(archive).toHaveAttribute("aria-describedby", "archive-balance-reason");
    expect(screen.getByText("Acerte as contas antes de arquivar.")).toBeInTheDocument();

    await userEvent.click(archive);

    expect(archiveGroup).not.toHaveBeenCalled();
    expect(unarchiveGroup).not.toHaveBeenCalled();
  });

  it("offers Desarquivar grupo for an archived group and unarchives through the mutation", async () => {
    vi.mocked(unarchiveGroup).mockResolvedValue(undefined);

    render(
      <GroupMembersSection
        settingsOnly
        snapshot={snapshot({ archivedAt: "2026-01-06T00:00:00Z" })}
        meId={meId}
        onDepart={vi.fn()} onShowBalances={vi.fn()}
      />,
    );

    const unarchive = screen.getByRole("button", { name: "Desarquivar grupo" });
    expect(unarchive).toBeEnabled();

    await userEvent.click(unarchive);

    await waitFor(() => {
      expect(unarchiveGroup).toHaveBeenCalledTimes(1);
      expect(unarchiveGroup).toHaveBeenCalledWith(groupId);
    });
    expect(archiveGroup).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledWith("Grupo desarquivado");
  });
});

describe("InviteByHandlePanel", () => {
  const members = [member(meId, "Eu"), member("u2", "Carol")];

  it("looks up a user by handle and sends an invite", async () => {
    const profile: UserProfileWithKey = {
      id: "u-found",
      handle: "dave",
      name: "Dave Lima",
      avatarUrl: null,
      isBot: false,
      key: null,
    };
    vi.mocked(findPersonByHandle).mockResolvedValue(profile);
    vi.mocked(inviteMember).mockResolvedValue({
      groupId,
      ledgerVersion: 2,
      eventId: 1,
    });
    const onInvited = vi.fn();

    render(
      <InviteByHandlePanel
        groupId={groupId}
        members={members}
        onClose={vi.fn()}
        onInvited={onInvited}
      />,
    );

    const input = screen.getByPlaceholderText("handle do usuário");
    fireEvent.change(input, { target: { value: "@dave" } });
    await userEvent.click(screen.getByRole("button", { name: "Buscar handle" }));

    await waitFor(() => {
      expect(findPersonByHandle).toHaveBeenCalledWith("dave");
    });

    expect(screen.getByText("Dave Lima")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Convidar" }));

    await waitFor(() => {
      expect(inviteMember).toHaveBeenCalledWith(groupId, "u-found");
      expect(onInvited).toHaveBeenCalled();
    });
  });

  it("shows Convidando… on the invite button while the invite is sent", async () => {
    const profile: UserProfileWithKey = {
      id: "u-found",
      handle: "dave",
      name: "Dave Lima",
      avatarUrl: null,
      isBot: false,
      key: null,
    };
    vi.mocked(findPersonByHandle).mockResolvedValue(profile);
    vi.mocked(inviteMember).mockReturnValueOnce(new Promise<never>(() => {}));

    render(
      <InviteByHandlePanel
        groupId={groupId}
        members={members}
        onClose={vi.fn()}
        onInvited={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByPlaceholderText("handle do usuário"), { target: { value: "@dave" } });
    await userEvent.click(screen.getByRole("button", { name: "Buscar handle" }));
    await userEvent.click(await screen.findByRole("button", { name: "Convidar" }));

    expect(await screen.findByRole("button", { name: "Convidando…" })).toBeDisabled();
  });

  it("keeps the handle lookup busy until the search settles", async () => {
    vi.mocked(findPersonByHandle).mockReturnValueOnce(new Promise<never>(() => {}));

    render(
      <InviteByHandlePanel
        groupId={groupId}
        members={members}
        onClose={vi.fn()}
        onInvited={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByPlaceholderText("handle do usuário"), { target: { value: "dave" } });
    const search = screen.getByRole("button", { name: "Buscar handle" });
    await userEvent.click(search);

    await waitFor(() => {
      expect(search).toHaveAttribute("aria-busy", "true");
    });
    expect(search).toBeDisabled();
  });

  it("shows a message when the user is not found", async () => {
    vi.mocked(findPersonByHandle).mockResolvedValue(null);

    render(
      <InviteByHandlePanel
        groupId={groupId}
        members={members}
        onClose={vi.fn()}
        onInvited={vi.fn()}
      />,
    );

    const input = screen.getByPlaceholderText("handle do usuário");
    fireEvent.change(input, { target: { value: "ninguem" } });
    await userEvent.click(screen.getByRole("button", { name: "Buscar handle" }));

    await waitFor(() => {
      expect(
        screen.getByText("Nenhum usuário encontrado com @ninguem"),
      ).toBeInTheDocument();
    });
  });

  it("warns when the user is already a member", async () => {
    const profile: UserProfileWithKey = {
      id: "u2",
      handle: "carol",
      name: "Carol",
      avatarUrl: null,
      isBot: false,
      key: null,
    };
    vi.mocked(findPersonByHandle).mockResolvedValue(profile);

    render(
      <InviteByHandlePanel
        groupId={groupId}
        members={members}
        onClose={vi.fn()}
        onInvited={vi.fn()}
      />,
    );

    const input = screen.getByPlaceholderText("handle do usuário");
    fireEvent.change(input, { target: { value: "carol" } });
    await userEvent.click(screen.getByRole("button", { name: "Buscar handle" }));

    await waitFor(() => {
      expect(screen.getByText("Já tá no grupo")).toBeInTheDocument();
    });
  });
});
