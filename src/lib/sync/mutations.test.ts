import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type {
  ChatMessage,
  GroupSnapshot,
  Me,
  MutationAck,
  Settlement,
  UserProfile,
} from "@/types/ledger";
import { useAppStore } from "@/stores/app-store";
import { rpc, rpcVoid } from "./client";
import { LedgerError, ledgerErrorMessage } from "./errors";
import { loadConversation, refreshGroup } from "./refresh";
import {
  markRead,
  notify,
  recordSettlement,
  sendMessage,
  voidSettlement,
} from "./mutations";
import {
  acceptInvitation,
  archiveGroup,

  cancelVendorCharge,
  clearPendingVendorChargeCancellations,
  confirmVendorCharge,
  createGroup,
  createInviteLink,
  deactivateInviteLink,
  declineInvitation,
  deleteGroup,
  dmErrorMessage,
  getOrCreateDm,
  inviteMember,
  createGuestClaimToken,
  joinViaLink,
  leaveGroup,
  lookupUserByHandle,
  retryPendingVendorChargeCancellations,
  recordVendorCharge,
  removeMember,
  unarchiveGroup,
  updateProfile,
} from "./mutations-group";

const authState = vi.hoisted(() => ({ generation: 0 }));
vi.mock("@/lib/sync/client", () => ({
  rpc: vi.fn(),
  rpcVoid: vi.fn(),
  getSupabase: vi.fn(),
  getAuthGeneration: () => authState.generation,
  onAuthGenerationChange: () => () => {},
  advanceAuthGeneration: () => {
    authState.generation += 1;
    return authState.generation;
  },
}));

vi.mock("@/lib/sync/refresh", () => ({
  refreshGroup: vi.fn(async () => {}),
  refreshExpense: vi.fn(async () => {}),
  loadMoreExpenses: vi.fn(async () => {}),
  loadActivity: vi.fn(async () => {}),
  loadConversation: vi.fn(async () => {}),
}));

const ME: Me = {
  id: "user-me",
  handle: "me_user",
  name: "Eu Mesmo",
  avatarUrl: null,
  isBot: false,
  email: "me@example.com",
  pixKeyType: "email",
  pixKeyHint: "me@example.com",
  onboarded: true,
  notificationPreferences: { expenses: true, settlements: true, nudges: true },
};

const USER_2: UserProfile = {
  id: "user-2",
  handle: "amigo",
  name: "Amigo",
  avatarUrl: null,
  isBot: false,
};

function makeGroupSnapshot(groupId = "group-1"): GroupSnapshot {
  return {
    group: {
      id: groupId,
      kind: "group",
      name: "Viagem",
      creatorId: ME.id,
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 1,
      createdAt: "2026-01-01T00:00:00.000Z",
    },
    dmCounterparty: null,
    members: [
      {
        groupId,
        userId: ME.id,
        status: "accepted",
        invitedBy: null,
        acceptedAt: "2026-01-01T00:00:00.000Z",
        user: ME,
      },
      {
        groupId,
        userId: USER_2.id,
        status: "accepted",
        invitedBy: ME.id,
        acceptedAt: "2026-01-01T00:00:00.000Z",
        user: USER_2,
      },
    ],
    balances: [
      { kind: "user", participantId: ME.id, netCents: 0 },
      { kind: "user", participantId: USER_2.id, netCents: 0 },
    ],
    guests: [],
    settlements: [],
    recentExpenses: [],
    expenseCount: 0,
    lastEventId: 10,
    unreadCount: 3,
    lastMessage: null,
    lastActivityAt: "2026-01-01T00:00:00.000Z",
    pairwiseEdges: [],
    archivedAt: null,
    financialHistorySharedAt: null,
    formerMembers: [],
  };
}

const SETTLE_ID = "22222222-2222-4222-8222-222222222222";

describe("mutations", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    authState.generation = 0;
    useAppStore.getState().reset();
    globalThis.fetch = vi.fn(async () => new Response("{}", { status: 200 }));
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  describe("rollback reconcile retry", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    function seedGroup(): void {
      useAppStore.setState({
        hydrated: true,
        me: ME,
        groups: { g1: makeGroupSnapshot("g1") },
        groupOrder: ["g1"],
        expenseLists: { g1: { ids: [], cursor: null, complete: true, total: null } },
        expenses: {},
        expenseDetails: {},
        activity: { items: [], oldestId: null, complete: false, read: { status: "idle" }, readIds: [], dismissedIds: [] },
        conversations: {},
        lastBootstrapAt: "2026-01-01T00:00:00.000Z",
      });
    }

    it("retries the reconcile after failed refreshes and stops once one succeeds", async () => {
      seedGroup();
      vi.mocked(rpc).mockRejectedValueOnce(new Error("invalid_wire"));
      vi.mocked(refreshGroup)
        .mockRejectedValueOnce(new Error("flap"))
        .mockRejectedValueOnce(new Error("flap"))
        .mockResolvedValueOnce(undefined);

      await expect(unarchiveGroup("g1")).rejects.toThrow("invalid_wire");
      expect(refreshGroup).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(500);
      expect(refreshGroup).toHaveBeenCalledTimes(2);

      await vi.advanceTimersByTimeAsync(1000);
      expect(refreshGroup).toHaveBeenCalledTimes(3);

      await vi.advanceTimersByTimeAsync(10_000);
      expect(refreshGroup).toHaveBeenCalledTimes(3);
    });

    it("stops after the attempt cap when every refresh fails", async () => {
      seedGroup();
      vi.mocked(rpc).mockRejectedValueOnce(new Error("invalid_wire"));
      vi.mocked(refreshGroup)
        .mockRejectedValueOnce(new Error("down"))
        .mockRejectedValueOnce(new Error("down"))
        .mockRejectedValueOnce(new Error("down"))
        .mockRejectedValueOnce(new Error("down"));

      await expect(unarchiveGroup("g1")).rejects.toThrow("invalid_wire");

      await vi.advanceTimersByTimeAsync(60_000);
      expect(refreshGroup).toHaveBeenCalledTimes(4);
    });
  });

  describe("sendMessage", () => {
    it("replaces the optimistic message by clientId", async () => {
      useAppStore.setState({
        hydrated: true,
        me: ME,
        groups: { g1: makeGroupSnapshot("g1") },
        groupOrder: ["g1"],
        expenseLists: {},
        expenses: {},
        expenseDetails: {},
        activity: { items: [], oldestId: null, complete: false, read: { status: "idle" }, readIds: [], dismissedIds: [] },
        conversations: {
          g1: {
            messages: [
              {
                id: "msg-old",
                clientId: "msg-old-client",
                groupId: "g1",
                senderId: USER_2.id,
                content: "Oi",
                erased: false,
                createdAt: "2026-01-01T00:00:00.000Z",
                sender: USER_2,
              },
            ],
            events: [],
            messageCursor: null,
            messagesComplete: true,
            eventCursor: null,
            eventsComplete: true,
            readWatermark: null,
            reconcile: { status: "ready", readableThroughMessageId: null },
          },
        },
        lastBootstrapAt: "2026-01-01T00:00:00.000Z",
      });

      vi.mocked(rpc).mockImplementationOnce(async (_name, args) => {
        const clientId =
          typeof args === "object" && args !== null && "p_client_id" in args && typeof args.p_client_id === "string"
            ? args.p_client_id
            : "msg-client";
        return {
          id: "msg-server-id",
          clientId,
          groupId: "g1",
          senderId: ME.id,
          content: "Tudo bem?",
          createdAt: "2026-01-01T00:01:00.000Z",
          sender: ME,
        };
      });

      const message = await sendMessage("g1", "Tudo bem?");
      expect(message.id).toBe("msg-server-id");

      const conversation = useAppStore.getState().conversations.g1;
      expect(conversation?.messages).toHaveLength(2);
      expect(conversation?.messages.map((m) => m.id)).toEqual(["msg-old", "msg-server-id"]);
      expect(conversation?.messages[1]?.clientId).toBe(message.clientId);
    });

    it("does not publish an acknowledgement after the account changes", async () => {
      useAppStore.setState({
        hydrated: true,
        me: ME,
        groups: { g1: makeGroupSnapshot("g1") },
        groupOrder: ["g1"],
      });
      const gate = Promise.withResolvers<ChatMessage>();
      vi.mocked(rpc).mockImplementationOnce(() => gate.promise);
      const pending = sendMessage("g1", "Conta antiga");
      authState.generation = 1;
      useAppStore.getState().reset();
      gate.resolve({
        id: "msg-stale",
        clientId: "stale-client",
        groupId: "g1",
        senderId: ME.id,
        content: "Conta antiga",
        erased: false,
        createdAt: "2026-01-01T00:01:00.000000Z",
        sender: ME,
      });

      await expect(pending).rejects.toMatchObject({ code: "unauthenticated" });
      expect(useAppStore.getState().conversations).toEqual({});
    });

    it("on failure removes the optimistic message and reloads the conversation", async () => {
      useAppStore.setState({
        hydrated: true,
        me: ME,
        groups: { g1: makeGroupSnapshot("g1") },
        groupOrder: ["g1"],
        expenseLists: {},
        expenses: {},
        expenseDetails: {},
        activity: { items: [], oldestId: null, complete: false, read: { status: "idle" }, readIds: [], dismissedIds: [] },
        conversations: {
          g1: {
            messages: [
              {
                id: "msg-old",
                clientId: "msg-old-client",
                groupId: "g1",
                senderId: USER_2.id,
                content: "Oi",
                erased: false,
                createdAt: "2026-01-01T00:00:00.000Z",
                sender: USER_2,
              },
            ],
            events: [],
            messageCursor: null,
            messagesComplete: true,
            eventCursor: null,
            eventsComplete: true,
            readWatermark: null,
            reconcile: { status: "ready", readableThroughMessageId: null },
          },
        },
        lastBootstrapAt: "2026-01-01T00:00:00.000Z",
      });

      vi.mocked(rpc).mockRejectedValueOnce(new Error("network"));

      await expect(sendMessage("g1", "Falha")).rejects.toThrow("network");

      const conversation = useAppStore.getState().conversations.g1;
      expect(conversation?.messages.map((m) => m.id)).toEqual(["msg-old"]);
      expect(loadConversation).toHaveBeenCalledWith("g1");
    });
  });

  describe("recordSettlement and voidSettlement", () => {
    it("sends both party ids, applies a confirmed settlement and moves balances", async () => {
      useAppStore.setState({
        hydrated: true,
        me: ME,
        groups: { g1: makeGroupSnapshot("g1") },
        groupOrder: ["g1"],
        expenseLists: {},
        expenses: {},
        expenseDetails: {},
        activity: { items: [], oldestId: null, complete: false, read: { status: "idle" }, readIds: [], dismissedIds: [] },
        conversations: {},
        lastBootstrapAt: "2026-01-01T00:00:00.000Z",
      });

      vi.mocked(rpc).mockResolvedValueOnce({
        groupId: "g1",
        settlementId: "settle-server-1",
        ledgerVersion: 1,
        eventId: 70,
      });

      const ack = await recordSettlement({
        operationId: SETTLE_ID,
        groupId: "g1",
        fromUserId: ME.id,
        toUserId: USER_2.id,
        amountCents: 2000,
      });
      expect(ack.settlementId).toBe("settle-server-1");

      expect(rpc).toHaveBeenCalledWith(
        "record_settlement",
        {
          p_operation_id: expect.any(String),
          p_group_id: "g1",
          p_from_user_id: ME.id,
          p_to_user_id: USER_2.id,
          p_amount_cents: 2000,
          p_allow_overpay: false,
        },
        expect.any(Function),
      );

      const group = useAppStore.getState().groups.g1;
      expect(group?.settlements).toHaveLength(1);
      const settlement = group?.settlements[0];
      expect(settlement?.id).toBe("settle-server-1");
      expect(settlement?.operationId).toEqual(expect.any(String));
      expect(settlement?.status).toBe("confirmed");
      expect(settlement?.confirmedAt).not.toBeNull();
      expect(settlement?.fromUserId).toBe(ME.id);
      expect(settlement?.toUserId).toBe(USER_2.id);
      const meBalance = group?.balances.find((b) => b.participantId === ME.id);
      const otherBalance = group?.balances.find((b) => b.participantId === USER_2.id);
      expect(meBalance?.netCents).toBe(2000);
      expect(otherBalance?.netCents).toBe(-2000);
    });

    it("rolls back the settlement and balances when the record fails", async () => {
      useAppStore.setState({
        hydrated: true,
        me: ME,
        groups: { g1: makeGroupSnapshot("g1") },
        groupOrder: ["g1"],
        expenseLists: {},
        expenses: {},
        expenseDetails: {},
        activity: { items: [], oldestId: null, complete: false, read: { status: "idle" }, readIds: [], dismissedIds: [] },
        conversations: {},
        lastBootstrapAt: "2026-01-01T00:00:00.000Z",
      });

      const prevGroup = useAppStore.getState().groups.g1;
      vi.mocked(rpc).mockRejectedValueOnce(new Error("not_party"));

      await expect(
        recordSettlement({
          operationId: SETTLE_ID,
          groupId: "g1",
          fromUserId: ME.id,
          toUserId: USER_2.id,
          amountCents: 2000,
        }),
      ).rejects.toThrow("not_party");

      expect(useAppStore.getState().groups.g1).toBe(prevGroup);
      expect(useAppStore.getState().groups.g1?.settlements).toHaveLength(0);
    });

    it("voids an applied settlement, removes it and restores balances", async () => {
      const applied: Settlement = {
        id: "s-applied",
        operationId: "op-applied",
        groupId: "g1",
        fromUserId: ME.id,
        toUserId: USER_2.id,
        amountCents: 1000,
        status: "confirmed",
        createdBy: ME.id,
        createdAt: "2026-01-01T00:00:00.000Z",
        confirmedAt: "2026-01-01T00:00:00.000Z",
        voidedAt: null,
        voidedBy: null,
      };
      const g1 = makeGroupSnapshot("g1");
      g1.settlements = [applied];
      g1.balances = [
        { kind: "user", participantId: ME.id, netCents: -1000 },
        { kind: "user", participantId: USER_2.id, netCents: 1000 },
      ];

      useAppStore.setState({
        hydrated: true,
        me: ME,
        groups: { g1 },
        groupOrder: ["g1"],
        expenseLists: {},
        expenses: {},
        expenseDetails: {},
        activity: {
          items: [
            {
              id: 90,
              groupId: "g1",
              actorId: ME.id,
              kind: "settlement_recorded",
              expenseId: null,
              settlementId: "s-applied",
              subjectUserId: USER_2.id,
              payload: { fromUserId: ME.id, toUserId: USER_2.id, amountCents: 1000 },
              createdAt: "2026-01-01T00:00:00.000Z",
              actor: null,
              expenseTitle: null,
            },
          ],
          oldestId: 90,
          complete: false,
          read: { status: "ready" },
          readIds: [],
          dismissedIds: [],
        },
        conversations: {},
        lastBootstrapAt: "2026-01-01T00:00:00.000Z",
      });

      vi.mocked(rpc).mockResolvedValueOnce({
        groupId: "g1",
        settlementId: "s-applied",
        ledgerVersion: 1,
        eventId: 80,
      });

      await voidSettlement("g1", "s-applied");

      const group = useAppStore.getState().groups.g1;
      expect(group?.settlements).toHaveLength(0);
      const meBalance = group?.balances.find((b) => b.participantId === ME.id);
      const otherBalance = group?.balances.find((b) => b.participantId === USER_2.id);
      expect(meBalance?.netCents).toBe(-2000);
      expect(otherBalance?.netCents).toBe(2000);
    });
  });

  describe("markRead", () => {
    it("keeps unread state until the server confirms the boundary", async () => {
      useAppStore.setState({
        hydrated: true,
        me: ME,
        groups: { g1: makeGroupSnapshot("g1") },
        groupOrder: ["g1"],
        expenseLists: {},
        expenses: {},
        expenseDetails: {},
        activity: { items: [], oldestId: null, complete: false, read: { status: "idle" }, readIds: [], dismissedIds: [] },
        conversations: {},
        lastBootstrapAt: "2026-01-01T00:00:00.000Z",
      });

      expect(useAppStore.getState().groups.g1?.unreadCount).toBe(3);

      vi.mocked(rpcVoid).mockRejectedValueOnce(new Error("failed"));
      await expect(markRead("g1", "message-3")).rejects.toThrow("failed");
      expect(useAppStore.getState().groups.g1?.unreadCount).toBe(3);
      expect(refreshGroup).toHaveBeenCalledWith("g1");

      vi.mocked(rpcVoid).mockResolvedValueOnce(undefined);
      await markRead("g1", "message-3");
      expect(useAppStore.getState().groups.g1?.unreadCount).toBe(3);
      expect(rpcVoid).toHaveBeenCalledWith("mark_read", {
        p_group_id: "g1",
        p_last_read_message_id: "message-3",
      });
    });
  });

  describe("notify", () => {
    it("does nothing if eventId is null and swallows fetch failure", async () => {
      notify(null);
      expect(globalThis.fetch).not.toHaveBeenCalled();

      vi.mocked(globalThis.fetch).mockRejectedValueOnce(new Error("404"));
      expect(() => notify(123)).not.toThrow();
    });
  });

  describe("group mutations", () => {
    it("creates group and awaits refreshGroup", async () => {
      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "new-g", ledgerVersion: 1, eventId: 100 });
      const ack = await createGroup("Novo Grupo", [USER_2.id]);
      expect(ack.groupId).toBe("new-g");
      expect(refreshGroup).toHaveBeenCalledWith("new-g");
    });

    it("invites, accepts, and declines membership", async () => {
      useAppStore.setState({
        hydrated: true,
        me: ME,
        groups: { g1: makeGroupSnapshot("g1") },
        groupOrder: ["g1"],
        expenseLists: {},
        expenses: {},
        expenseDetails: {},
        activity: { items: [], oldestId: null, complete: false, read: { status: "idle" }, readIds: [], dismissedIds: [] },
        conversations: {},
        lastBootstrapAt: "2026-01-01T00:00:00.000Z",
      });

      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "g1", ledgerVersion: 1, eventId: 101 });
      await inviteMember("g1", USER_2.id);

      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "g1", ledgerVersion: 1, eventId: 102 });
      await acceptInvitation("g1");

      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "g1", ledgerVersion: 1, eventId: null });
      await declineInvitation("g1");
      expect(useAppStore.getState().groups.g1).toBeUndefined();
    });

    it("fails an accept the refreshed membership does not confirm", async () => {
      useAppStore.setState({
        hydrated: true,
        me: ME,
        // Refresh is mocked, so the store keeps this unconfirmed membership.
        groups: {
          g1: {
            ...makeGroupSnapshot("g1"),
            members: [
              {
                groupId: "g1",
                userId: ME.id,
                status: "invited" as const,
                invitedBy: USER_2.id,
                acceptedAt: null,
                user: { id: ME.id, handle: ME.handle, name: ME.name, avatarUrl: null, isBot: false },
              },
            ],
          },
        },
        groupOrder: ["g1"],
      });

      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "g1", ledgerVersion: 1, eventId: 1 });
      await expect(acceptInvitation("g1")).rejects.toThrow();
      // The screen must not unlock chat on an unconfirmed transition.
      expect(useAppStore.getState().groups.g1?.members[0]?.status).toBe("invited");
    });

    it("drops a declined group without re-reading it", async () => {
      useAppStore.setState({
        hydrated: true,
        me: ME,
        groups: { g1: makeGroupSnapshot("g1") },
        groupOrder: ["g1"],
      });

      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "g1", ledgerVersion: 1, eventId: 103 });

      await expect(declineInvitation("g1")).resolves.toMatchObject({ eventId: 103 });
      expect(refreshGroup).not.toHaveBeenCalled();
      expect(useAppStore.getState().groups.g1).toBeUndefined();
      expect(useAppStore.getState().groupOrder).toEqual([]);
      expect(globalThis.fetch).toHaveBeenCalledWith(
        "/api/notify",
        expect.objectContaining({ body: JSON.stringify({ eventId: 103 }) }),
      );
    });

    it("leaves and deletes group", async () => {
      useAppStore.setState({
        hydrated: true,
        me: ME,
        groups: { g1: makeGroupSnapshot("g1") },
        groupOrder: ["g1"],
        expenseLists: {},
        expenses: {},
        expenseDetails: {},
        activity: { items: [], oldestId: null, complete: false, read: { status: "idle" }, readIds: [], dismissedIds: [] },
        conversations: {},
        lastBootstrapAt: "2026-01-01T00:00:00.000Z",
      });

      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "g1", ledgerVersion: 1, eventId: 103 });
      await leaveGroup("g1");
      expect(useAppStore.getState().groups.g1).toBeUndefined();

      useAppStore.setState({
        hydrated: true,
        me: ME,
        groups: { g1: makeGroupSnapshot("g1") },
        groupOrder: ["g1"],
        expenseLists: {},
        expenses: {},
        expenseDetails: {},
        activity: { items: [], oldestId: null, complete: false, read: { status: "idle" }, readIds: [], dismissedIds: [] },
        conversations: {},
        lastBootstrapAt: "2026-01-01T00:00:00.000Z",
      });

      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "g1" });
      await deleteGroup("g1");
      expect(useAppStore.getState().groups.g1).toBeUndefined();
    });

    it("removes the group optimistically and restores it when leaving fails", async () => {
      const snapshot = makeGroupSnapshot("g1");
      useAppStore.setState({
        hydrated: true,
        me: ME,
        groups: { g1: snapshot },
        groupOrder: ["g1"],
      });

      const pending = Promise.withResolvers<MutationAck>();
      vi.mocked(rpc).mockImplementationOnce(() => pending.promise);
      const leaving = leaveGroup("g1");

      // The group disappears before the server answers.
      expect(useAppStore.getState().groups.g1).toBeUndefined();
      expect(useAppStore.getState().groupOrder).toEqual([]);

      pending.resolve({ groupId: "g1", ledgerVersion: 2, eventId: 106 });
      await leaving;
      expect(useAppStore.getState().groups.g1).toBeUndefined();

      useAppStore.setState({
        hydrated: true,
        me: ME,
        groups: { g1: makeGroupSnapshot("g1") },
        groupOrder: ["g1"],
      });

      const failing = Promise.withResolvers<MutationAck>();
      vi.mocked(rpc).mockImplementationOnce(() => failing.promise);
      const rollback = leaveGroup("g1");
      expect(useAppStore.getState().groups.g1).toBeUndefined();

      failing.reject(new LedgerError("outstanding_balance"));
      await expect(rollback).rejects.toThrow();
      expect(useAppStore.getState().groups.g1).toEqual(snapshot);
      expect(useAppStore.getState().groupOrder).toEqual(["g1"]);
    });

    it("does not hand a left group back after the account changed mid-request", async () => {
      useAppStore.setState({
        hydrated: true,
        me: ME,
        groups: { g1: makeGroupSnapshot("g1") },
        groupOrder: ["g1"],
      });
      const failing = Promise.withResolvers<MutationAck>();
      vi.mocked(rpc).mockImplementationOnce(() => failing.promise);
      const leaving = leaveGroup("g1");

      authState.generation += 1;
      useAppStore.getState().reset();
      failing.reject(new LedgerError("unauthenticated"));

      await expect(leaving).rejects.toThrow();
      expect(useAppStore.getState().groups).toEqual({});
      expect(refreshGroup).not.toHaveBeenCalled();
    });

    it("archives optimistically and applies the ack timestamp", async () => {
      const snapshot = makeGroupSnapshot("g1");
      useAppStore.setState({
        hydrated: true,
        me: ME,
        groups: { g1: snapshot },
        groupOrder: ["g1"],
      });

      vi.mocked(rpc).mockResolvedValueOnce({
        groupId: "g1",
        archivedAt: "2026-09-10T08:00:00.000Z",
      });
      await archiveGroup("g1");

      expect(useAppStore.getState().groups.g1?.archivedAt).toBe("2026-09-10T08:00:00.000Z");
      expect(rpc).toHaveBeenCalledWith(
        "archive_group",
        { p_group_id: "g1" },
        expect.any(Function),
      );
    });

    it("restores the prior archive state when archiving fails", async () => {
      const snapshot = makeGroupSnapshot("g1");
      useAppStore.setState({
        hydrated: true,
        me: ME,
        groups: { g1: snapshot },
        groupOrder: ["g1"],
      });

      const failing = Promise.withResolvers<unknown>();
      vi.mocked(rpc).mockImplementationOnce(() => failing.promise);
      const pending = archiveGroup("g1");
      expect(useAppStore.getState().groups.g1?.archivedAt).not.toBeNull();

      failing.reject(new LedgerError("outstanding_balance"));
      await expect(pending).rejects.toMatchObject({ code: "outstanding_balance" });

      const restored = useAppStore.getState().groups.g1;
      expect(restored?.archivedAt).toBeNull();
      expect(restored).toEqual(snapshot);
      expect(refreshGroup).toHaveBeenCalledWith("g1");
    });

    it("unarchives optimistically and restores the archived timestamp when it fails", async () => {
      const snapshot = makeGroupSnapshot("g1");
      snapshot.archivedAt = "2026-09-10T08:00:00.000Z";
      useAppStore.setState({
        hydrated: true,
        me: ME,
        groups: { g1: snapshot },
        groupOrder: ["g1"],
      });

      const failing = Promise.withResolvers<unknown>();
      vi.mocked(rpc).mockImplementationOnce(() => failing.promise);
      const pending = unarchiveGroup("g1");
      expect(useAppStore.getState().groups.g1?.archivedAt).toBeNull();

      failing.reject(new LedgerError("network"));
      await expect(pending).rejects.toMatchObject({ code: "network" });
      expect(useAppStore.getState().groups.g1?.archivedAt).toBe("2026-09-10T08:00:00.000Z");
      expect(useAppStore.getState().groups.g1).toEqual(snapshot);
      expect(refreshGroup).toHaveBeenCalledWith("g1");

      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "g1", archivedAt: null });
      await unarchiveGroup("g1");
      expect(useAppStore.getState().groups.g1?.archivedAt).toBeNull();
    });

    it("keeps a refresh that landed before the ack and does not re-archive the group", async () => {
      const snapshot = makeGroupSnapshot("g1");
      useAppStore.setState({
        hydrated: true,
        me: ME,
        groups: { g1: snapshot },
        groupOrder: ["g1"],
      });

      const ack = Promise.withResolvers<unknown>();
      vi.mocked(rpc).mockImplementationOnce(() => ack.promise);
      const pending = archiveGroup("g1");
      expect(useAppStore.getState().groups.g1?.archivedAt).not.toBeNull();

      useAppStore.getState().setGroupArchivedAt("g1", null);

      ack.resolve({ groupId: "g1", archivedAt: "2026-09-10T08:00:00.000Z" });
      await pending;

      expect(useAppStore.getState().groups.g1?.archivedAt).toBeNull();
    });

    it("keeps the previous account's profile out of the store after a switch", async () => {
      useAppStore.setState({ me: ME });
      const pending = Promise.withResolvers<Me>();
      vi.mocked(rpc).mockImplementationOnce(() => pending.promise);
      const saving = updateProfile({ name: "Nome Antigo" });

      authState.generation += 1;
      useAppStore.getState().reset();
      pending.resolve({ ...ME, name: "Nome Antigo" });

      await saving;
      expect(useAppStore.getState().me).toBeNull();
    });

    it("loads the saved store before a join from outside the app writes into it", async () => {
      useAppStore.setState({ hydrated: false, me: null });
      const order: string[] = [];
      const rehydrate = vi.spyOn(useAppStore.persist, "rehydrate").mockImplementation(async () => {
        order.push("rehydrate");
      });
      vi.mocked(refreshGroup).mockImplementationOnce(async () => {
        order.push("refresh");
      });
      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "g1", ledgerVersion: 1, eventId: 7 });

      await joinViaLink("tok123");

      expect(order).toEqual(["rehydrate", "refresh"]);
      rehydrate.mockRestore();
    });

    it("patches me optimistically for updateProfile and rolls back on failure", async () => {
      useAppStore.setState({ me: ME });

      const pending = Promise.withResolvers<Me>();
      vi.mocked(rpc).mockImplementationOnce(() => pending.promise);
      const saving = updateProfile({
        name: "Nome Novo",
        notificationPreferences: { nudges: false },
      });

      // The caller's edits are visible before the server answers, and a
      // partial preference payload merges instead of replacing.
      expect(useAppStore.getState().me).toMatchObject({
        name: "Nome Novo",
        notificationPreferences: { expenses: true, settlements: true, nudges: false },
      });

      pending.resolve({ ...ME, name: "Nome Novo" });
      await expect(saving).resolves.toMatchObject({ name: "Nome Novo" });
      expect(useAppStore.getState().me?.name).toBe("Nome Novo");

      const failing = Promise.withResolvers<Me>();
      vi.mocked(rpc).mockImplementationOnce(() => failing.promise);
      const rejected = updateProfile({ handle: "novo_handle" });
      expect(useAppStore.getState().me?.handle).toBe("novo_handle");

      failing.reject(new LedgerError("handle_taken"));
      await expect(rejected).rejects.toThrow();
      expect(useAppStore.getState().me).toEqual({ ...ME, name: "Nome Novo" });
    });

    it("sends the DM invite push even when the overview refresh fails", async () => {
      useAppStore.setState({ me: ME });

      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "dm-1", ledgerVersion: 1, eventId: 77, created: true });
      vi.mocked(refreshGroup).mockRejectedValueOnce(new LedgerError("not_a_member"));

      await expect(getOrCreateDm(USER_2.id)).rejects.toThrow(LedgerError);

      expect(globalThis.fetch).toHaveBeenCalledWith(
        "/api/notify",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ eventId: 77 }),
          keepalive: true,
        }),
      );
    });

    it("creates DM, links, and updates profile", async () => {
      useAppStore.setState({ me: ME });

      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "dm-1", ledgerVersion: 1, eventId: 77, created: true });
      const dm = await getOrCreateDm(USER_2.id);
      expect(dm).toEqual({ groupId: "dm-1", created: true });
      expect(globalThis.fetch).toHaveBeenCalledTimes(1);
      expect(globalThis.fetch).toHaveBeenCalledWith(
        "/api/notify",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ eventId: 77 }),
          keepalive: true,
        }),
      );

      vi.mocked(globalThis.fetch).mockClear();
      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "dm-1", ledgerVersion: 1, eventId: null, created: false });
      const existingDm = await getOrCreateDm(USER_2.id);
      expect(existingDm).toEqual({ groupId: "dm-1", created: false });
      expect(globalThis.fetch).not.toHaveBeenCalled();

      const link = { groupId: "g1", token: "tok123", expiresAt: null, maxUses: null };
      vi.mocked(rpc).mockResolvedValueOnce(link);
      const createdLink = await createInviteLink("g1", null, null);
      expect(createdLink).toEqual(link);

      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "g1" });
      await deactivateInviteLink("g1");

      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "g1", ledgerVersion: 1, eventId: 104 });
      await joinViaLink("tok123");

      const updatedMe = { ...ME, name: "Novo Nome" };
      vi.mocked(rpc).mockResolvedValueOnce(updatedMe);
      const resMe = await updateProfile({ name: "Novo Nome" });
      expect(resMe.name).toBe("Novo Nome");
      expect(useAppStore.getState().me?.name).toBe("Novo Nome");
    });

    it("looks up user through the route boundary, issues a guest token, and manages vendor charges", async () => {
      const fetchMock = vi.fn<typeof fetch>(async () => new Response("{}", { status: 200 }));
      fetchMock.mockResolvedValueOnce(
        new Response(JSON.stringify({ profile: USER_2 }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
      globalThis.fetch = fetchMock;
      const user = await lookupUserByHandle("amigo");
      expect(user).toEqual(USER_2);
      expect(fetchMock).toHaveBeenCalledWith("/api/users/lookup?handle=amigo");

      vi.mocked(rpc).mockResolvedValueOnce({ token: "gst1_abc", expiresAt: "2026-09-18T00:00:00Z" });
      const issued = await createGuestClaimToken("guest-1");
      expect(issued).toEqual({ token: "gst1_abc", expiresAt: "2026-09-18T00:00:00Z" });


      const charge = {
        id: "vc-1",
        userId: ME.id,
        amountCents: 500,
        description: "Taxa",
        status: "pending" as const,
        createdAt: "2026-01-01T00:00:00.000Z",
        confirmedAt: null,
      };

      vi.mocked(rpc).mockResolvedValueOnce(charge);
      const rec = await recordVendorCharge(500, "Taxa");
      expect(rec).toEqual(charge);

      vi.mocked(rpc).mockResolvedValueOnce({ ...charge, status: "received" as const });
      const conf = await confirmVendorCharge("vc-1");
      expect(conf.status).toBe("received");

      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "g1", ledgerVersion: 1, eventId: 106 });
      await removeMember("g1", USER_2.id);
    });
    it("cancels a vendor charge through the void RPC", async () => {
      vi.mocked(rpcVoid).mockResolvedValueOnce(undefined);
      await cancelVendorCharge("vc-cancel");
      expect(rpcVoid).toHaveBeenCalledWith(
        "cancel_vendor_charge",
        { p_charge_id: "vc-cancel" },
      );
    });
    it("retains failed cancellation work for an explicit retry", async () => {
      clearPendingVendorChargeCancellations();
      vi.mocked(rpcVoid).mockRejectedValueOnce(new Error("offline"));

      await expect(cancelVendorCharge("vc-retry")).rejects.toThrow("offline");

      vi.mocked(rpcVoid).mockResolvedValueOnce(undefined);
      await retryPendingVendorChargeCancellations();

      expect(rpcVoid).toHaveBeenCalledTimes(2);
      clearPendingVendorChargeCancellations();
    });
    it("drops terminal cancellation failures instead of retrying them", async () => {
      clearPendingVendorChargeCancellations();
      vi.mocked(rpcVoid).mockRejectedValueOnce(
        new LedgerError("charge_already_received"),
      );

      await expect(cancelVendorCharge("vc-terminal")).rejects.toThrow();

      vi.mocked(rpcVoid).mockClear();
      await retryPendingVendorChargeCancellations();
      expect(rpcVoid).not.toHaveBeenCalled();
    });

    it("shares one in-flight cancellation across concurrent drains", async () => {
      clearPendingVendorChargeCancellations();
      vi.mocked(rpcVoid).mockRejectedValueOnce(new Error("offline"));
      await expect(cancelVendorCharge("vc-dedup")).rejects.toThrow("offline");

      const { promise, resolve } = Promise.withResolvers<void>();
      vi.mocked(rpcVoid).mockReturnValueOnce(promise);
      const first = retryPendingVendorChargeCancellations();
      const second = retryPendingVendorChargeCancellations();
      await vi.waitFor(() => expect(rpcVoid).toHaveBeenCalledTimes(2));

      resolve();
      await Promise.all([first, second]);
      expect(rpcVoid).toHaveBeenCalledTimes(2);
    });
  });

  describe("dmErrorMessage", () => {
    it("uses dm-specific copy for member_excluded and the ledger copy otherwise", () => {
      expect(dmErrorMessage(new LedgerError("member_excluded"))).toBe(
        "Essa pessoa não está aceitando conversas suas.",
      );

      expect(dmErrorMessage(new LedgerError("user_not_found"))).toBe(
        ledgerErrorMessage(new LedgerError("user_not_found")),
      );

      const fallback = ledgerErrorMessage(new Error("offline"));
      expect(dmErrorMessage(new Error("offline"))).toBe(fallback);
      expect(dmErrorMessage("some string")).toBe(fallback);
    });
  });

  describe("lookupUserByHandle", () => {
    function routeResponse(status: number, body: unknown): Response {
      return new Response(body === null ? null : JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      });
    }

    function stubRoute(response: Response): Mock<typeof fetch> {
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(response);
      globalThis.fetch = fetchMock;
      return fetchMock;
    }

    it("returns the decoded profile for a 200 route answer", async () => {
      stubRoute(routeResponse(200, { profile: USER_2 }));

      await expect(lookupUserByHandle("  Amigo  ")).resolves.toEqual(USER_2);
      expect(globalThis.fetch).toHaveBeenCalledWith("/api/users/lookup?handle=%20%20Amigo%20%20");
    });

    it("cancels a pending lookup without returning an available handle", async () => {
      globalThis.fetch = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => {
        const pending = Promise.withResolvers<Response>();
        init?.signal?.addEventListener("abort", () => pending.reject(new DOMException("Aborted", "AbortError")), { once: true });
        return pending.promise;
      });
      const controller = new AbortController();
      const result = lookupUserByHandle("amigo", controller.signal);
      const rejected = expect(result).rejects.toMatchObject({ code: "network" });
      controller.abort();
      await rejected;
    });

    it("maps the route's 404 to null, keeping not-found distinct from failure", async () => {
      stubRoute(routeResponse(404, { error: "Usuário não encontrado" }));

      await expect(lookupUserByHandle("ghost")).resolves.toBeNull();
    });

    it("throws instead of resolving null when the route rate-limits the caller", async () => {
      stubRoute(routeResponse(429, { error: "Muitas requisições. Tente novamente em alguns segundos." }));

      await expect(lookupUserByHandle("amigo")).rejects.toMatchObject({ code: "unknown" });
    });

    it("maps a 401 route answer to the sync unauthenticated code", async () => {
      stubRoute(routeResponse(401, { error: "Não autenticado" }));

      await expect(lookupUserByHandle("amigo")).rejects.toMatchObject({
        code: "unauthenticated",
      });
    });

    it("throws a transport failure when the route is unreachable", async () => {
      globalThis.fetch = vi.fn<typeof fetch>().mockRejectedValue(new Error("offline"));

      await expect(lookupUserByHandle("amigo")).rejects.toMatchObject({ code: "network" });
    });

    it("throws invalid_wire when a 200 answer carries an unusable profile", async () => {
      stubRoute(routeResponse(200, { profile: { id: "user-2", handle: 42 } }));

      await expect(lookupUserByHandle("amigo")).rejects.toMatchObject({ code: "invalid_wire" });
    });
  });
});
