import { act, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RequestError } from "@/shared/kernel/request-error";
import { makeGroupMember } from "@/test/fixtures";
import { useAppStore } from "@/store/app-store";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { Me } from "@/people/domain/person";
import { useInvitationActions } from "./use-invitation-actions";

const { mockAccept, mockDecline, mockPreviewNet, mockToast } = vi.hoisted(() => ({
  mockAccept: vi.fn(),
  mockDecline: vi.fn(),
  mockPreviewNet: vi.fn(),
  mockToast: { error: vi.fn(), success: vi.fn() },
}));

vi.mock("@/groups/application/answer-invitation", () => ({
  acceptInvitation: mockAccept,
  declineInvitation: mockDecline,
  readInvitationNetForConsent: mockPreviewNet,
}));

vi.mock("react-hot-toast", () => ({
  default: mockToast,
}));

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

function invitedSnapshot(groupId: string, kind: "group" | "dm" = "group"): GroupSnapshot {
  const inviter = makeGroupMember("user-2", "Bruno");
  return {
    group: {
      id: groupId,
      kind,
      name: kind === "dm" ? "" : "Viagem",
      creatorId: "user-2",
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 1,
      createdAt: "2026-01-01T00:00:00Z",
    },
    dmCounterparty: null,
    dmState: "normal",
    members: [
      inviter,
      {
        ...makeGroupMember("user-1", "Alice"),
        status: "invited",
        invitedBy: "user-2",
        acceptedAt: null,
      },
    ],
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
}

function renderDecline(onDeclined = vi.fn()) {
  function Decline() {
    const { decline, declineDialog } = useInvitationActions();
    return (
      <>
        <button type="button" onClick={() => void decline("g1", onDeclined)}>
          Recusar
        </button>
        {declineDialog}
      </>
    );
  }
  render(<Decline />);
  return { user: userEvent.setup(), onDeclined };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockPreviewNet.mockResolvedValue(0);
  useAppStore.getState().reset();
  useAppStore.setState({
    me,
    groups: { g1: invitedSnapshot("g1") },
    groupOrder: ["g1"],
  });
});

describe("useInvitationActions", () => {
  it("accept toasts success only after the mutation resolves", async () => {
    const { promise: acceptPromise, resolve: resolveAccept } = Promise.withResolvers<unknown>();
    mockAccept.mockReturnValueOnce(acceptPromise);

    const { result } = renderHook(() => useInvitationActions());

    let accept!: Promise<boolean>;
    await act(async () => {
      accept = result.current.accept("g1");
    });

    expect(mockAccept).toHaveBeenCalledWith("g1");
    expect(result.current.pendingGroupId).toBe("g1");
    expect(mockToast.success).not.toHaveBeenCalled();

    await act(async () => {
      resolveAccept({ eventId: 1 });
      await accept;
    });

    expect(mockToast.success).toHaveBeenCalledWith("Convite aceito");
    expect(await accept).toBe(true);
    expect(result.current.pendingGroupId).toBeNull();
  });

  it("accept failure toasts the ledger message and does not touch the store", async () => {
    mockAccept.mockRejectedValueOnce(new RequestError("not_invited"));
    const groupsBefore = useAppStore.getState().groups;

    const { result } = renderHook(() => useInvitationActions());

    let ok = true;
    await act(async () => {
      ok = await result.current.accept("g1");
    });

    expect(ok).toBe(false);
    expect(mockToast.error).toHaveBeenCalledWith("Essa pessoa não tem convite pendente.");
    expect(mockToast.success).not.toHaveBeenCalled();
    expect(useAppStore.getState().groups).toBe(groupsBefore);
    expect(useAppStore.getState().groups.g1?.members).toEqual(
      expect.arrayContaining([expect.objectContaining({ userId: me.id, status: "invited" })]),
    );
    expect(result.current.pendingGroupId).toBeNull();
  });

  it("declines only after the question, holding it open until the server answers", async () => {
    const declining = Promise.withResolvers<unknown>();
    mockDecline.mockReturnValueOnce(declining.promise);
    const { user, onDeclined } = renderDecline();

    await user.click(screen.getByRole("button", { name: "Recusar" }));
    const question = await screen.findByRole("alertdialog", { name: "Recusar o convite pra Viagem?" });
    expect(mockDecline).not.toHaveBeenCalled();

    await user.click(within(question).getByRole("button", { name: "Recusar convite" }));
    expect(mockDecline).toHaveBeenCalledExactlyOnceWith("g1");
    expect(within(question).getByRole("button", { name: "Recusando…" })).toHaveAttribute("aria-disabled", "true");
    expect(within(question).getByRole("button", { name: "Cancelar" })).toBeDisabled();
    expect(onDeclined).not.toHaveBeenCalled();

    declining.resolve({ eventId: 2 });
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(onDeclined).toHaveBeenCalledOnce();
    expect(mockToast.success).toHaveBeenCalledExactlyOnceWith("Convite recusado");
  });

  it("keeps the invite when the question is cancelled", async () => {
    const { user, onDeclined } = renderDecline();

    await user.click(screen.getByRole("button", { name: "Recusar" }));
    const question = await screen.findByRole("alertdialog");
    await user.click(within(question).getByRole("button", { name: "Cancelar" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(mockDecline).not.toHaveBeenCalled();
    expect(onDeclined).not.toHaveBeenCalled();
  });

  it.each([
    [0, "Pra entrar depois, você vai precisar de um convite novo."],
    [300, "Você tem saldo em aberto aqui. Dá pra recusar mesmo assim."],
    [null, "Não deu pra conferir se você tem saldo em aberto aqui. Dá pra recusar mesmo assim."],
  ])("says what declining does with an open balance of %s", async (net, description) => {
    mockPreviewNet.mockResolvedValue(net);
    const { user } = renderDecline();

    await user.click(screen.getByRole("button", { name: "Recusar" }));

    expect(await screen.findByRole("alertdialog")).toHaveAccessibleDescription(description);
  });

  it("asks about a conversation by the person's name", async () => {
    useAppStore.setState({ groups: { g1: invitedSnapshot("g1", "dm") } });
    const { user } = renderDecline();

    await user.click(screen.getByRole("button", { name: "Recusar" }));

    expect(await screen.findByRole("alertdialog", { name: "Recusar a conversa com Bruno?" })).toBeInTheDocument();
  });

  it.each([
    ["network", "Não deu para falar com o servidor. Tente de novo."],
    ["decline_rate_limited", "Você recusou muitos convites hoje. Tente de novo amanhã."],
  ] as const)("reads a %s failure out in the question and keeps the invitation", async (code, message) => {
    mockDecline.mockRejectedValueOnce(new RequestError(code));
    const groupsBefore = useAppStore.getState().groups;
    const { user, onDeclined } = renderDecline();

    await user.click(screen.getByRole("button", { name: "Recusar" }));
    const question = await screen.findByRole("alertdialog");
    await user.click(within(question).getByRole("button", { name: "Recusar convite" }));

    expect(await within(question).findByRole("alert")).toHaveTextContent(message);
    expect(within(question).getByRole("button", { name: "Recusar convite" })).toBeEnabled();
    expect(mockToast.success).not.toHaveBeenCalled();
    expect(onDeclined).not.toHaveBeenCalled();
    expect(useAppStore.getState().groups).toBe(groupsBefore);
  });
});
