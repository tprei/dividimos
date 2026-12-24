import { act, renderHook } from "@testing-library/react";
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
  mockPreviewNet: vi.fn().mockResolvedValue(0),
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

function invitedSnapshot(groupId: string): GroupSnapshot {
  const inviter = makeGroupMember("user-2", "Bruno");
  return {
    group: {
      id: groupId,
      kind: "group",
      name: "Viagem",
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

beforeEach(() => {
  vi.clearAllMocks();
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
      expect.arrayContaining([
        expect.objectContaining({ userId: me.id, status: "invited" }),
      ]),
    );
    expect(result.current.pendingGroupId).toBeNull();
  });

  it("decline toasts success without refreshing the group", async () => {
    mockDecline.mockResolvedValueOnce({ eventId: 2 });

    const { result } = renderHook(() => useInvitationActions());

    let declined = false;
    await act(async () => {
      declined = await result.current.decline("g1");
    });

    expect(declined).toBe(true);
    expect(mockDecline).toHaveBeenCalledWith("g1");
    expect(mockToast.success).toHaveBeenCalledWith("Convite recusado");
    expect(result.current.pendingGroupId).toBeNull();
  });

  it("decline failure toasts the ledger message and does not touch the store", async () => {
    mockDecline.mockRejectedValueOnce(new RequestError("network"));
    const groupsBefore = useAppStore.getState().groups;

    const { result } = renderHook(() => useInvitationActions());

    let declined = true;
    await act(async () => {
      declined = await result.current.decline("g1");
    });

    expect(declined).toBe(false);
    expect(mockToast.error).toHaveBeenCalledWith(expect.any(String));
    expect(mockToast.success).not.toHaveBeenCalled();
    expect(useAppStore.getState().groups).toBe(groupsBefore);
    expect(result.current.pendingGroupId).toBeNull();
  });

  it("toasts the decline budget refusal and keeps the invitation", async () => {
    mockDecline.mockRejectedValueOnce(new RequestError("decline_rate_limited"));
    const groupsBefore = useAppStore.getState().groups;
    const { result } = renderHook(() => useInvitationActions());

    await act(async () => {
      expect(await result.current.decline("g1")).toBe(false);
    });

    expect(mockToast.error).toHaveBeenCalledExactlyOnceWith(
      "Você recusou muitos convites hoje. Tente de novo amanhã.",
    );
    expect(mockToast.success).not.toHaveBeenCalled();
    expect(useAppStore.getState().groups).toBe(groupsBefore);
    expect(result.current.pendingGroupId).toBeNull();
  });
});
