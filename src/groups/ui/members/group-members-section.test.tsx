import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GroupMembersSection } from "./group-members-section";
import { GroupInvitePanel } from "@/groups/ui/invite/group-invite-panel";
import toast from "react-hot-toast";
import type { GroupSnapshot, GroupMember } from "@/groups/domain/group";
import type { UserProfileWithKey } from "@/people/domain/account-key";
import type { Me, Person } from "@/people/domain/person";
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

function member(userId: string, name: string, status: GroupMember["status"] = "accepted"): GroupMember {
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
    guests: [{ id: "guest-1", displayName: "Bruno", expenseId: "e1", billCount: 1 }],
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
        onDepart={vi.fn()}
        onShowBalances={vi.fn()}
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
        onDepart={vi.fn()}
        onShowBalances={vi.fn()}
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
        onDepart={vi.fn()}
        onShowBalances={vi.fn()}
      />,
    );

    expect(screen.queryByRole("button", { name: /Excluir grupo/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Sair do grupo/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mais opções para Eu Mesmo" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mais opções para Carol Criadora" })).not.toBeInTheDocument();
  });

  it("offers a plain member nothing but the guest's invite", () => {
    render(
      <GroupMembersSection
        issuingGuestId={null}
        onShareGuest={vi.fn()}
        snapshot={snapshot()}
        meId={meId}
        onDepart={vi.fn()}
        onShowBalances={vi.fn()}
      />,
    );

    expect(screen.getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual([
      "Mais opções para Bruno",
    ]);
  });

  it("puts you first, then who created the group, then the others and the guests", () => {
    render(
      <GroupMembersSection
        issuingGuestId={null}
        onShareGuest={vi.fn()}
        snapshot={snapshot()}
        meId={meId}
        onDepart={vi.fn()}
        onShowBalances={vi.fn()}
      />,
    );

    const names = ["Eu Mesmo", "Carol Criadora", "Dave Convidado", "Bruno"].map((name) => screen.getByTitle(name));
    for (const [index, name] of names.slice(1).entries()) {
      expect(names[index].compareDocumentPosition(name)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    }
  });

  it("keeps the creator's self identity alongside their role", () => {
    render(
      <GroupMembersSection
        issuingGuestId={null}
        onShareGuest={vi.fn()}
        snapshot={snapshot()}
        meId={creatorId}
        onDepart={vi.fn()}
        onShowBalances={vi.fn()}
      />,
    );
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
        onDepart={vi.fn()}
        onShowBalances={vi.fn()}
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
    render(
      <GroupMembersSection
        issuingGuestId={null}
        onShareGuest={vi.fn()}
        snapshot={snapshot()}
        meId={creatorId}
        onDepart={vi.fn()}
        onShowBalances={vi.fn()}
      />,
    );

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
        onDepart={onDepart}
        onShowBalances={vi.fn()}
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

    render(
      <GroupMembersSection
        settingsOnly
        snapshot={snapshot()}
        meId={meId}
        onDepart={onDepart}
        onShowBalances={vi.fn()}
      />,
    );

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
    render(
      <GroupMembersSection
        issuingGuestId={null}
        onShareGuest={vi.fn()}
        snapshot={unsettled}
        meId={creatorId}
        onDepart={vi.fn()}
        onShowBalances={onShowBalances}
      />,
    );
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
        onDepart={onDepart}
        onShowBalances={vi.fn()}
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
        onDepart={vi.fn()}
        onShowBalances={vi.fn()}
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
        onDepart={vi.fn()}
        onShowBalances={vi.fn()}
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
        onDepart={vi.fn()}
        onShowBalances={vi.fn()}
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
        onDepart={vi.fn()}
        onShowBalances={vi.fn()}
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
        onDepart={vi.fn()}
        onShowBalances={vi.fn()}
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
        onDepart={vi.fn()}
        onShowBalances={vi.fn()}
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

function person(id: string, name: string, handle: string): Person {
  return { id, name, handle, avatarUrl: null, isBot: false };
}

function accepted(user: Person, status: GroupMember["status"] = "accepted"): GroupMember {
  return { groupId, userId: user.id, status, invitedBy: null, acceptedAt: null, user };
}

function knownFrom(id: string, kind: "dm" | "group", people: Person[]): GroupSnapshot {
  const base = snapshot();
  return snapshot({
    group: { ...base.group, id, kind },
    members: [accepted(ME), ...people.map((user) => accepted(user))],
  });
}

function seedKnown(...snapshots: GroupSnapshot[]) {
  useAppStore.setState({
    groups: Object.fromEntries(snapshots.map((known) => [known.group.id, known])),
    groupOrder: snapshots.map((known) => known.group.id),
  });
}

describe("GroupInvitePanel", () => {
  const ana = person("u-ana", "Ana Souza", "ana");
  const bia = person("u-bia", "Bia Lima", "bia");
  const carol = person("u2", "Carol Dias", "carol");
  const members = [accepted(ME), accepted(carol)];
  const dave: UserProfileWithKey = { ...person("u-found", "Dave Lima", "dave"), key: null };
  const ack = { groupId, ledgerVersion: 2, eventId: 1 };

  beforeEach(() => {
    useAppStore.setState({ groups: {}, groupOrder: [], blockedUsers: [] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function renderPanel(panelMembers: GroupMember[] = members) {
    const onInvited = vi.fn();
    render(<GroupInvitePanel groupId={groupId} members={panelMembers} onClose={vi.fn()} onInvited={onInvited} />);
    return { onInvited, search: screen.getByRole("textbox", { name: "Buscar pessoas" }) };
  }

  it("invites a recent DM contact without typing or looking up a handle", async () => {
    seedKnown(knownFrom("dm-ana", "dm", [ana]), knownFrom("g-bia", "group", [bia]));
    vi.mocked(inviteMember).mockResolvedValue(ack);
    const { onInvited, search } = renderPanel();

    expect(search).not.toHaveFocus();
    expect(screen.getByRole("button", { name: "Convidar Bia Lima" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Convidar Ana Souza" }));

    await waitFor(() => expect(onInvited).toHaveBeenCalledOnce());
    expect(inviteMember).toHaveBeenCalledWith(groupId, "u-ana");
    expect(findPersonByHandle).not.toHaveBeenCalled();
  });

  it("leaves out people who are blocked, already in the group or invited", () => {
    const eva = person("u-eva", "Eva Reis", "eva");
    const fabio = person("u-fabio", "Fábio Melo", "fabio");
    seedKnown(knownFrom("g-known", "group", [ana, carol, eva, fabio]));
    useAppStore.setState({ blockedUsers: [eva] });

    renderPanel([...members, accepted(fabio, "invited")]);

    expect(screen.getByRole("button", { name: "Convidar Ana Souza" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Convidar Carol Dias" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Convidar Eva Reis" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Convidar Fábio Melo" })).not.toBeInTheDocument();
  });

  it("shows six recent people, then the rest on request", async () => {
    const people = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => person(`u-${n}`, `Pessoa ${n}`, `pessoa${n}`));
    seedKnown(knownFrom("g-known", "group", people));
    renderPanel();

    expect(screen.getByRole("button", { name: "Convidar Pessoa 6" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Convidar Pessoa 7" })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Ver mais pessoas" }));

    expect(screen.getByRole("button", { name: "Convidar Pessoa 7" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Convidar Pessoa 8" })).toBeInTheDocument();
  });

  it("filters everyone known by name, including people not yet shown, without a lookup", async () => {
    const people = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => person(`u-${n}`, `Pessoa ${n}`, `pessoa${n}`));
    seedKnown(knownFrom("g-known", "group", people));
    vi.mocked(inviteMember).mockResolvedValue(ack);
    const { search } = renderPanel();

    await userEvent.type(search, "Pessoa 8");
    expect(screen.queryByRole("button", { name: "Convidar Pessoa 1" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Convidar Pessoa 8" }));

    expect(inviteMember).toHaveBeenCalledWith(groupId, "u-8");
    expect(findPersonByHandle).not.toHaveBeenCalled();
  });

  it("waits for the current handle owner before offering an exact match", async () => {
    vi.useFakeTimers();
    seedKnown(knownFrom("g-known", "group", [ana]));
    vi.mocked(findPersonByHandle).mockResolvedValue({ ...ana, key: null });
    const { search } = renderPanel();

    fireEvent.change(search, { target: { value: "@ana" } });
    expect(screen.getByRole("status", { name: "Buscando @ana" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Convidar Ana Souza" })).not.toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(1000));

    expect(findPersonByHandle).toHaveBeenCalledOnce();
    expect(screen.getAllByRole("button", { name: "Convidar Ana Souza" })).toHaveLength(1);
  });

  it.each([
    ["a recent contact", "ana"],
    ["a member", "carol"],
  ])("invites whoever owns a handle now when it used to belong to %s", async (_, handle) => {
    seedKnown(knownFrom("g-known", "group", [ana]));
    vi.mocked(findPersonByHandle).mockResolvedValue({ ...person("u-new", "Outra Pessoa", handle), key: null });
    vi.mocked(inviteMember).mockResolvedValue(ack);
    const { search } = renderPanel();

    fireEvent.change(search, { target: { value: `@${handle}` } });
    await userEvent.click(await screen.findByRole("button", { name: "Convidar Outra Pessoa" }));

    expect(inviteMember).toHaveBeenCalledExactlyOnceWith(groupId, "u-new");
    expect(screen.queryByRole("button", { name: "Convidar Ana Souza" })).not.toBeInTheDocument();
  });

  it("does not suggest someone who left the conversation, but finds them by handle", async () => {
    const bruno = person("u-bruno", "Bruno Reis", "bruno");
    seedKnown({ ...knownFrom("dm-bruno", "dm", []), dmCounterparty: bruno });
    vi.mocked(findPersonByHandle).mockResolvedValue({ ...bruno, key: null });
    const { search } = renderPanel();

    expect(screen.queryByRole("button", { name: "Convidar Bruno Reis" })).not.toBeInTheDocument();
    fireEvent.change(search, { target: { value: "@bruno" } });

    expect(await screen.findByRole("button", { name: "Convidar Bruno Reis" })).toBeEnabled();
  });

  it("marks the chosen person as pending and holds the other invites", async () => {
    seedKnown(knownFrom("g-known", "group", [ana, bia]));
    vi.mocked(inviteMember).mockReturnValueOnce(new Promise<never>(() => {}));
    renderPanel();

    await userEvent.click(screen.getByRole("button", { name: "Convidar Ana Souza" }));

    expect(screen.getByRole("button", { name: "Convidando Ana Souza…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Convidar Bia Lima" })).toBeDisabled();
  });

  it("reports a refused invite and lets it be tried again", async () => {
    seedKnown(knownFrom("g-known", "group", [ana]));
    vi.mocked(inviteMember).mockRejectedValueOnce(new RequestError("invite_rate_limited"));
    const { onInvited } = renderPanel();

    await userEvent.click(screen.getByRole("button", { name: "Convidar Ana Souza" }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        "Você enviou muitos convites em pouco tempo. Espere um pouco e tente de novo.",
      );
    });
    expect(screen.getByRole("button", { name: "Convidar Ana Souza" })).toBeEnabled();
    expect(onInvited).not.toHaveBeenCalled();
  });

  it("searches an exact handle on Enter even when a recent contact matches the prefix", async () => {
    seedKnown(knownFrom("dm-dave", "dm", [person("u-other", "Dave Rocha", "daverocha")]));
    vi.mocked(findPersonByHandle).mockResolvedValue(dave);
    vi.mocked(inviteMember).mockResolvedValue(ack);
    const { onInvited, search } = renderPanel();

    await userEvent.type(search, "dave");
    expect(screen.getByRole("button", { name: "Convidar Dave Rocha" })).toBeEnabled();
    expect(findPersonByHandle).not.toHaveBeenCalled();
    await userEvent.keyboard("{Enter}");

    expect(search).toHaveValue("@dave");
    await userEvent.click(await screen.findByRole("button", { name: "Convidar Dave Lima" }));

    expect(findPersonByHandle).toHaveBeenCalledWith("dave", expect.any(AbortSignal));
    expect(inviteMember).toHaveBeenCalledWith(groupId, "u-found");
    await waitFor(() => expect(onInvited).toHaveBeenCalledOnce());
  });

  it("keeps the lookup busy until the search settles", async () => {
    vi.mocked(findPersonByHandle).mockReturnValueOnce(new Promise<never>(() => {}));
    const { search } = renderPanel();

    fireEvent.change(search, { target: { value: "@dave" } });

    expect(screen.getByRole("status", { name: "Buscando @dave" })).toBeInTheDocument();
    await waitFor(() => expect(findPersonByHandle).toHaveBeenCalledOnce());
    expect(screen.getByRole("status", { name: "Buscando @dave" })).toBeInTheDocument();
  });

  it("says nobody was found after Buscar @handle", async () => {
    vi.mocked(findPersonByHandle).mockResolvedValue(null);
    const { search } = renderPanel();

    await userEvent.type(search, "ninguem");
    await userEvent.click(screen.getByRole("button", { name: "Buscar @ninguem" }));

    expect(await screen.findByText("Ninguém com @ninguem")).toBeInTheDocument();
    expect(findPersonByHandle).toHaveBeenCalledWith("ninguem", expect.any(AbortSignal));
  });

  it("retries a failed lookup", async () => {
    vi.mocked(findPersonByHandle).mockRejectedValueOnce(new RequestError("unknown")).mockResolvedValueOnce(dave);
    const { search } = renderPanel();

    fireEvent.change(search, { target: { value: "@dave" } });
    expect(await screen.findByText("Não foi possível buscar @dave.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Convidar Dave Lima" })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));

    expect(await screen.findByRole("button", { name: "Convidar Dave Lima" })).toBeInTheDocument();
    expect(findPersonByHandle).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["member", "accepted", "Essa pessoa já está no grupo."],
    ["invitee", "invited", "Essa pessoa já tem convite pendente."],
  ] as const)("offers no invite when a new handle belongs to a %s", async (_, status, notice) => {
    vi.mocked(findPersonByHandle).mockResolvedValue({ ...carol, handle: "carol.nova", key: null });
    const { search } = renderPanel([accepted(ME), accepted(carol, status)]);

    fireEvent.change(search, { target: { value: "@carol.nova" } });

    expect(await screen.findByText(notice)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Convidar Carol Dias" })).not.toBeInTheDocument();
  });

  it("offers no invite for a blocked person's handle", async () => {
    vi.mocked(findPersonByHandle).mockResolvedValue(dave);
    useAppStore.setState({ blockedUsers: [person("u-found", "Dave Lima", "dave")] });
    const { search } = renderPanel();

    fireEvent.change(search, { target: { value: "@dave" } });

    expect(
      await screen.findByText("Você bloqueou essa pessoa. Para convidar, desbloqueie em Configurações."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Convidar Dave Lima" })).not.toBeInTheDocument();
  });
});
