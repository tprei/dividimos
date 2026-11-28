import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type {
  ChatMessage,
  ExpenseHeader,
  ExpensePayload,
  GroupSnapshot,
  Me,
  MutationAck,
  Settlement,
  UserProfile,
} from "@/types/ledger";
import { useAppStore } from "@/stores/app-store";
import { advanceAuthGeneration, rpc, rpcVoid } from "./client";
import { LedgerError, ledgerErrorMessage } from "./errors";
import { loadConversation, refreshExpense, refreshGroup } from "./refresh";
import {
  adoptInviteKeyring,
  ensureSessionAccountKeys,
  inviteeWraps,
  inviteLinkKeyring,
  newGroupKeyring,
  rememberContactKey,
  rotateGroupIfRequired,
  syncKeyrings,
} from "./keys";
import { fromBase64Url, toBase64Url, toPgBytea } from "@/lib/e2ee/bytes";
import { foldKey } from "@/lib/ledger/facts/nets";
import { emptyGroupLedgerState, type GroupLedgerState } from "@/lib/ledger/facts/fold";
import type * as EncryptedLedgerRefresh from "./encrypted-ledger-refresh";
import { requireReadyLedger } from "./encrypted-ledger-refresh";
import {
  createPlaintextExpense as createExpense,
  deletePlaintextExpense as deleteExpense,
  editPlaintextExpense as editExpense,
  markRead,
  notify,
  recordPlaintextSettlement as recordSettlement,
  restorePlaintextExpense as restoreExpense,
  sendMessage,
  voidPlaintextSettlement as voidSettlement,
} from "./mutations";
import {
  acceptInvitation,
  archiveGroup,
  claimPlaintextGuest as claimGuest,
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
  createPlaintextGuestClaimToken as createGuestClaimToken,
  joinViaLink,
  leaveGroup,
  lookupUserByHandle,
  retryPendingVendorChargeCancellations,
  recordVendorCharge,
  readGroupNetForConsent,
  removeMember,
  sendNudge,
  unarchiveGroup,
  updateProfile,
} from "./mutations-group";

const authState = vi.hoisted(() => ({ generation: 0 }));
vi.mock("@/lib/sync/client", () => ({
  rpc: vi.fn(),
  rpcVoid: vi.fn(),
  getSupabase: vi.fn(),
  getAuthGeneration: () => authState.generation,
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

vi.mock("@/lib/sync/keys", () => ({
  newGroupKeyring: vi.fn(async (input: { groupId: string }) => ({
    groupId: input.groupId,
    wraps: [],
    proof: { commitment: new Uint8Array(32), signature: new Uint8Array(64), creatorGeneration: 1 },
    commit: async () => {},
  })),
  inviteeWraps: vi.fn(async () => null),
  syncKeyrings: vi.fn(async () => {}),
  rememberContactKey: vi.fn(),
  inviteLinkKeyring: vi.fn(async () => null),
  adoptInviteKeyring: vi.fn(async () => {}),
  ensureSessionAccountKeys: vi.fn(async () => {}),
  withCurrentEpoch: (_groupId: string, write: () => Promise<unknown>) => write(),
  rotateGroupIfRequired: vi.fn(async () => false),
}));

vi.mock("@/lib/sync/encrypted-ledger-refresh", async (importOriginal) => ({
  ...(await importOriginal<typeof EncryptedLedgerRefresh>()),
  requireReadyLedger: vi.fn(async (groupId: string) => emptyGroupLedgerState(groupId)),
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

const PROOF = {
  epoch: 1,
  creatorId: ME.id,
  creatorGeneration: 1,
  commitment: new Uint8Array([1, 2]),
  signature: new Uint8Array([3, 4]),
};
const PROOF_ARGS = { p_commitment: "\\x0102", p_signature: "\\x0304", p_creator_generation: 1 };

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
    dmState: "normal",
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

function ledgerWithNets(nets: Record<string, number>): GroupLedgerState {
  const state = emptyGroupLedgerState("g1");
  for (const [userId, net] of Object.entries(nets)) state.rawNets.set(foldKey("user", userId), net);
  return state;
}

const CLIENT_ID = "11111111-1111-4111-8111-111111111111";
const SETTLE_ID = "22222222-2222-4222-8222-222222222222";

const HEADER: ExpenseHeader = {
  occurredOn: "2026-01-02",
  title: "Almoço",
  merchantName: "Restaurante",
  expenseType: "single_amount",
  totalCents: 5000,
  serviceFeeBasisPoints: 0,
  fixedFeeCents: 0,
};

const PAYLOAD: ExpensePayload = {
  items: [],
  participants: [
    { kind: "user", userId: ME.id },
    { kind: "user", userId: USER_2.id },
  ],
  shares: [2500, 2500],
  payers: [{ participantIndex: 0, amountCents: 5000 }],
  itemAssignments: null,
};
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

  describe("createExpense", () => {
    it("inserts optimistic summary and balances, replaces id on ack", async () => {
      const g1 = makeGroupSnapshot("g1");
      useAppStore.setState({
        hydrated: true,
        me: ME,
        groups: { g1 },
        groupOrder: ["g1"],
        expenseLists: { g1: { ids: [], cursor: null, complete: true, total: null } },
        expenses: {},
        expenseDetails: {},
        activity: { items: [], oldestId: null, complete: false, read: { status: "idle" }, readIds: [], dismissedIds: [] },
        conversations: {},
        lastBootstrapAt: "2026-01-01T00:00:00.000Z",
      });

      const ack: MutationAck = {
        groupId: "g1",
        expenseId: "exp-ack-1",
        versionNo: 1,
        ledgerVersion: 2,
        eventId: 42,
      };
      vi.mocked(rpc).mockResolvedValueOnce(ack);

      const result = await createExpense({ groupId: "g1", clientId: CLIENT_ID, header: HEADER, payload: PAYLOAD });

      expect(result).toEqual(ack);
      expect(rpc).toHaveBeenCalledWith(
        "create_expense",
        expect.objectContaining({
          p_client_id: CLIENT_ID,
          p_group_id: "g1",
          p_occurred_on: HEADER.occurredOn,
          p_title: HEADER.title,
          p_merchant_name: HEADER.merchantName,
          p_expense_type: HEADER.expenseType,
          p_total_cents: HEADER.totalCents,
          p_service_fee_bps: HEADER.serviceFeeBasisPoints,
          p_fixed_fee_cents: HEADER.fixedFeeCents,
          p_payload: PAYLOAD,
          p_chave_acesso: undefined,
        }),
        expect.any(Function),
      );

      const state = useAppStore.getState();
      expect(state.expenses["exp-ack-1"]).toBeDefined();
      expect(state.expenses["exp-ack-1"]?.title).toBe(HEADER.title);
      expect(state.expenses["exp-ack-1"]?.myShareCents).toBe(2500);
      expect(state.expenses["exp-ack-1"]?.myPaidCents).toBe(5000);
      expect(state.expenseLists.g1?.ids).toEqual(["exp-ack-1"]);

      const meBalance = state.groups.g1?.balances.find((b) => b.participantId === ME.id);
      const u2Balance = state.groups.g1?.balances.find((b) => b.participantId === USER_2.id);
      expect(meBalance?.netCents).toBe(2500);
      expect(u2Balance?.netCents).toBe(-2500);

      expect(refreshGroup).toHaveBeenCalledWith("g1");
      expect(globalThis.fetch).toHaveBeenCalledWith(
        "/api/notify",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ eventId: 42 }),
          keepalive: true,
        }),
      );
    });

    it("on rejection removes only the optimistic summary and triggers refreshGroup", async () => {
      const g1 = makeGroupSnapshot("g1");
      useAppStore.setState({
        hydrated: true,
        me: ME,
        groups: { g1 },
        groupOrder: ["g1"],
        expenseLists: { g1: { ids: ["old-exp"], cursor: null, complete: true, total: null } },
        expenses: {
          "old-exp": {
            id: "old-exp",
            groupId: "g1",
            creatorId: ME.id,
            status: "active",
            occurredOn: "2026-01-01",
            createdAt: "2026-01-01T00:00:00.000Z",
            versionNo: 1,
            title: "Antiga",
            merchantName: null,
            expenseType: "single_amount",
            totalCents: 1000,
            myShareCents: 500,
            myPaidCents: 1000,
            participantCount: 2,
          },
        },
        expenseDetails: {},
        activity: { items: [], oldestId: null, complete: false, read: { status: "idle" }, readIds: [], dismissedIds: [] },
        conversations: {},
        lastBootstrapAt: "2026-01-01T00:00:00.000Z",
      });

      const prevGroup = useAppStore.getState().groups.g1;
      vi.mocked(rpc).mockRejectedValueOnce(new Error("network"));

      await expect(
        createExpense({ groupId: "g1", clientId: CLIENT_ID, header: HEADER, payload: PAYLOAD }),
      ).rejects.toThrow("network");

      const state = useAppStore.getState();
      expect(Object.keys(state.expenses)).toEqual(["old-exp"]);
      expect(state.expenses["old-exp"]?.title).toBe("Antiga");
      expect(state.expenseLists.g1?.ids).toEqual(["old-exp"]);
      expect(state.groups.g1).toBe(prevGroup);
      expect(refreshGroup).toHaveBeenCalledWith("g1");
    });
    it("does not roll back a newer optimistic retry reusing the draft client id", async () => {
      const g1 = makeGroupSnapshot("g1");
      useAppStore.setState({
        hydrated: true,
        me: ME,
        groups: { g1 },
        groupOrder: ["g1"],
        expenseLists: { g1: { ids: [], cursor: null, complete: true, total: null } },
        expenses: {},
        expenseDetails: {},
        activity: { items: [], oldestId: null, complete: false, read: { status: "idle" }, readIds: [], dismissedIds: [] },
        conversations: {},
        lastBootstrapAt: "2026-01-01T00:00:00.000Z",
      });

      let rejectFirst!: (error: Error) => void;
      const firstRpc = new Promise<never>((_, reject) => {
        rejectFirst = reject;
      });
      const ack: MutationAck = {
        groupId: "g1",
        expenseId: "exp-retry-2",
        versionNo: 1,
        ledgerVersion: 2,
        eventId: 43,
      };
      vi.mocked(rpc).mockImplementationOnce(() => firstRpc).mockResolvedValueOnce(ack);

      const clientId = "stable-draft-id";
      const first = createExpense({ groupId: "g1", header: HEADER, payload: PAYLOAD, clientId });
      const second = createExpense({ groupId: "g1", header: HEADER, payload: PAYLOAD, clientId });
      rejectFirst(new Error("network"));

      await expect(first).rejects.toThrow("network");
      await expect(second).resolves.toEqual(ack);
      expect(useAppStore.getState().expenses["exp-retry-2"]?.title).toBe(HEADER.title);
    });


    it("on rejection keeps an unrelated group refreshed mid-flight", async () => {
      const g1 = makeGroupSnapshot("g1");
      const g2 = makeGroupSnapshot("g2");
      useAppStore.setState({
        hydrated: true,
        me: ME,
        groups: { g1, g2 },
        groupOrder: ["g1", "g2"],
        expenseLists: { g1: { ids: [], cursor: null, complete: true, total: null } },
        expenses: {},
        expenseDetails: {},
        activity: { items: [], oldestId: null, complete: false, read: { status: "idle" }, readIds: [], dismissedIds: [] },
        conversations: {},
        lastBootstrapAt: "2026-01-01T00:00:00.000Z",
      });

      vi.mocked(rpc).mockImplementationOnce(async () => {
        const refreshed = makeGroupSnapshot("g2");
        refreshed.group.ledgerVersion = 9;
        refreshed.balances = [{ kind: "user", participantId: ME.id, netCents: -900 }];
        useAppStore.getState().applyLedgerProjection({
          snapshot: refreshed,
          status: { kind: "ready", lastSeq: 0 },
          health: {},
        });
        throw new Error("network");
      });

      await expect(
        createExpense({ groupId: "g1", clientId: CLIENT_ID, header: HEADER, payload: PAYLOAD }),
      ).rejects.toThrow("network");

      const state = useAppStore.getState();
      expect(state.groups.g2?.group.ledgerVersion).toBe(9);
      expect(state.groups.g2?.balances).toEqual([{ kind: "user", participantId: ME.id, netCents: -900 }]);
      expect(state.expenses).toEqual({});
      expect(refreshGroup).toHaveBeenCalledWith("g1");
    });

    it("on rejection skips the group restore when a refresh replaced the group mid-flight", async () => {
      const g1 = makeGroupSnapshot("g1");
      useAppStore.setState({
        hydrated: true,
        me: ME,
        groups: { g1 },
        groupOrder: ["g1"],
        expenseLists: { g1: { ids: [], cursor: null, complete: true, total: null } },
        expenses: {},
        expenseDetails: {},
        activity: { items: [], oldestId: null, complete: false, read: { status: "idle" }, readIds: [], dismissedIds: [] },
        conversations: {},
        lastBootstrapAt: "2026-01-01T00:00:00.000Z",
      });

      const refreshed = makeGroupSnapshot("g1");
      refreshed.group.ledgerVersion = 9;
      refreshed.balances = [{ kind: "user", participantId: ME.id, netCents: -900 }];
      vi.mocked(rpc).mockImplementationOnce(async () => {
        useAppStore.getState().applyLedgerProjection({
          snapshot: refreshed,
          status: { kind: "ready", lastSeq: 0 },
          health: {},
        });
        throw new Error("network");
      });

      await expect(
        createExpense({ groupId: "g1", clientId: CLIENT_ID, header: HEADER, payload: PAYLOAD }),
      ).rejects.toThrow("network");

      expect(useAppStore.getState().groups.g1).toBe(refreshed);
      expect(refreshGroup).toHaveBeenCalledWith("g1");
    });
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

      await expect(
        createExpense({ groupId: "g1", clientId: CLIENT_ID, header: HEADER, payload: PAYLOAD }),
      ).rejects.toThrow("invalid_wire");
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

      await expect(
        createExpense({ groupId: "g1", clientId: CLIENT_ID, header: HEADER, payload: PAYLOAD }),
      ).rejects.toThrow("invalid_wire");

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

  describe("editExpense", () => {
    it("updates summary and balances and handles rollback on failure", async () => {
      const g1 = makeGroupSnapshot("g1");
      g1.balances = [
        { kind: "user", participantId: ME.id, netCents: 2500 },
        { kind: "user", participantId: USER_2.id, netCents: -2500 },
      ];

      const initialSummary = {
        id: "exp-1",
        groupId: "g1",
        creatorId: ME.id,
        status: "active" as const,
        occurredOn: "2026-01-02",
        createdAt: "2026-01-02T00:00:00.000Z",
        versionNo: 1,
        title: "Almoço",
        merchantName: null,
        expenseType: "single_amount" as const,
        totalCents: 5000,
        myShareCents: 2500,
        myPaidCents: 5000,
        participantCount: 2,
      };

      const detail = {
        expense: {
          id: "exp-1",
          groupId: "g1",
          creatorId: ME.id,
          status: "active" as const,
          currentVersionNo: 1,
          occurredOn: "2026-01-02",
          createdAt: "2026-01-02T00:00:00.000Z",
          deletedAt: null,
          deletedBy: null,
        },
        current: {
          expenseId: "exp-1",
          versionNo: 1,
          authorId: ME.id,
          createdAt: "2026-01-02T00:00:00.000Z",
          ...HEADER,
          payload: PAYLOAD,
          changeSummary: null,
        },
        versions: [],
        participants: [],
        group: { id: "g1", name: "Viagem", kind: "group" as const },
      };

      useAppStore.setState({
        hydrated: true,
        me: ME,
        groups: { g1 },
        groupOrder: ["g1"],
        expenseLists: { g1: { ids: ["exp-1"], cursor: null, complete: true, total: null } },
        expenses: { "exp-1": initialSummary },
        expenseDetails: { "exp-1": detail },
        activity: { items: [], oldestId: null, complete: false, read: { status: "idle" }, readIds: [], dismissedIds: [] },
        conversations: {},
        lastBootstrapAt: "2026-01-01T00:00:00.000Z",
      });

      const newHeader: ExpenseHeader = { ...HEADER, totalCents: 8000 };
      const newPayload: ExpensePayload = {
        ...PAYLOAD,
        shares: [4000, 4000],
        payers: [{ participantIndex: 0, amountCents: 8000 }],
      };

      vi.mocked(rpc).mockRejectedValueOnce(new Error("stale_version"));

      await expect(
        editExpense({
          expenseId: "exp-1",
          expectedVersionNo: 1,
          header: newHeader,
          payload: newPayload,
        }),
      ).rejects.toThrow("stale_version");
      expect(useAppStore.getState().expenses["exp-1"]).toBe(initialSummary);

      vi.mocked(rpc).mockResolvedValueOnce({
        groupId: "g1",
        expenseId: "exp-1",
        versionNo: 2,
        ledgerVersion: 3,
        eventId: 55,
      });

      const ack = await editExpense({
        expenseId: "exp-1",
        expectedVersionNo: 1,
        header: newHeader,
        payload: newPayload,
      });

      expect(ack.versionNo).toBe(2);
      expect(refreshExpense).toHaveBeenCalledWith("exp-1");
      expect(refreshGroup).toHaveBeenCalledWith("g1");
      const meBalance = useAppStore.getState().groups.g1?.balances.find((b) => b.participantId === ME.id);
      expect(meBalance?.netCents).toBe(4000);
    });

    it("skips the optimistic balance patch while the stored payload has an unresolved guest", async () => {
      const g1 = makeGroupSnapshot("g1");
      g1.balances = [
        { kind: "user", participantId: ME.id, netCents: 2500 },
        { kind: "user", participantId: USER_2.id, netCents: -2500 },
      ];

      const initialSummary = {
        id: "exp-1",
        groupId: "g1",
        creatorId: ME.id,
        status: "active" as const,
        occurredOn: "2026-01-02",
        createdAt: "2026-01-02T00:00:00.000Z",
        versionNo: 1,
        title: "Almoço",
        merchantName: null,
        expenseType: "single_amount" as const,
        totalCents: 5000,
        myShareCents: 2500,
        myPaidCents: 5000,
        participantCount: 2,
      };

      const unresolvedPayload: ExpensePayload = {
        items: [],
        participants: [
          { kind: "user", userId: ME.id },
          { kind: "guest", guestId: null, displayName: "Convidado" },
        ],
        shares: [2500, 2500],
        payers: [{ participantIndex: 0, amountCents: 5000 }],
        itemAssignments: null,
      };

      const detail = {
        expense: {
          id: "exp-1",
          groupId: "g1",
          creatorId: ME.id,
          status: "active" as const,
          currentVersionNo: 1,
          occurredOn: "2026-01-02",
          createdAt: "2026-01-02T00:00:00.000Z",
          deletedAt: null,
          deletedBy: null,
        },
        current: {
          expenseId: "exp-1",
          versionNo: 1,
          authorId: ME.id,
          createdAt: "2026-01-02T00:00:00.000Z",
          ...HEADER,
          payload: unresolvedPayload,
          changeSummary: null,
        },
        versions: [],
        participants: [],
        group: { id: "g1", name: "Viagem", kind: "group" as const },
      };

      useAppStore.setState({
        hydrated: true,
        me: ME,
        groups: { g1 },
        groupOrder: ["g1"],
        expenseLists: { g1: { ids: ["exp-1"], cursor: null, complete: true, total: null } },
        expenses: { "exp-1": initialSummary },
        expenseDetails: { "exp-1": detail },
        activity: { items: [], oldestId: null, complete: false, read: { status: "idle" }, readIds: [], dismissedIds: [] },
        conversations: {},
        lastBootstrapAt: "2026-01-01T00:00:00.000Z",
      });

      const resolvedPayload: ExpensePayload = {
        items: [],
        participants: [
          { kind: "user", userId: ME.id },
          { kind: "guest", guestId: "guest-1", displayName: "Convidado" },
        ],
        shares: [4000, 1000],
        payers: [{ participantIndex: 0, amountCents: 5000 }],
        itemAssignments: null,
      };

      vi.mocked(rpc).mockResolvedValueOnce({
        groupId: "g1",
        expenseId: "exp-1",
        versionNo: 2,
        ledgerVersion: 3,
        eventId: 56,
      });

      const ack = await editExpense({
        expenseId: "exp-1",
        expectedVersionNo: 1,
        header: HEADER,
        payload: resolvedPayload,
      });

      expect(ack.versionNo).toBe(2);
      expect(useAppStore.getState().groups.g1?.balances).toEqual([
        { kind: "user", participantId: ME.id, netCents: 2500 },
        { kind: "user", participantId: USER_2.id, netCents: -2500 },
      ]);
      expect(useAppStore.getState().expenses["exp-1"]?.versionNo).toBe(2);
    });
  });

  describe("deleteExpense and restoreExpense", () => {
    it("flips status and balances on delete and restore", async () => {
      const g1 = makeGroupSnapshot("g1");
      g1.balances = [
        { kind: "user", participantId: ME.id, netCents: 2500 },
        { kind: "user", participantId: USER_2.id, netCents: -2500 },
      ];

      const summary = {
        id: "exp-1",
        groupId: "g1",
        creatorId: ME.id,
        status: "active" as const,
        occurredOn: "2026-01-02",
        createdAt: "2026-01-02T00:00:00.000Z",
        versionNo: 1,
        title: "Almoço",
        merchantName: null,
        expenseType: "single_amount" as const,
        totalCents: 5000,
        myShareCents: 2500,
        myPaidCents: 5000,
        participantCount: 2,
      };

      const detail = {
        expense: {
          id: "exp-1",
          groupId: "g1",
          creatorId: ME.id,
          status: "active" as const,
          currentVersionNo: 1,
          occurredOn: "2026-01-02",
          createdAt: "2026-01-02T00:00:00.000Z",
          deletedAt: null,
          deletedBy: null,
        },
        current: {
          expenseId: "exp-1",
          versionNo: 1,
          authorId: ME.id,
          createdAt: "2026-01-02T00:00:00.000Z",
          ...HEADER,
          payload: PAYLOAD,
          changeSummary: null,
        },
        versions: [],
        participants: [],
        group: { id: "g1", name: "Viagem", kind: "group" as const },
      };

      useAppStore.setState({
        hydrated: true,
        me: ME,
        groups: { g1 },
        groupOrder: ["g1"],
        expenseLists: { g1: { ids: ["exp-1"], cursor: null, complete: true, total: null } },
        expenses: { "exp-1": summary },
        expenseDetails: { "exp-1": detail },
        activity: { items: [], oldestId: null, complete: false, read: { status: "idle" }, readIds: [], dismissedIds: [] },
        conversations: {},
        lastBootstrapAt: "2026-01-01T00:00:00.000Z",
      });

      vi.mocked(rpc).mockResolvedValueOnce({
        groupId: "g1",
        expenseId: "exp-1",
        versionNo: 1,
        ledgerVersion: 3,
        eventId: 60,
      });

      await deleteExpense("exp-1");

      expect(useAppStore.getState().expenses["exp-1"]?.status).toBe("deleted");
      expect(useAppStore.getState().groups.g1?.balances).toEqual([]);

      vi.mocked(rpc).mockResolvedValueOnce({
        groupId: "g1",
        expenseId: "exp-1",
        versionNo: 1,
        ledgerVersion: 4,
        eventId: 61,
      });

      await restoreExpense("exp-1");

      expect(useAppStore.getState().expenses["exp-1"]?.status).toBe("active");
      const meBalance = useAppStore.getState().groups.g1?.balances.find((b) => b.participantId === ME.id);
      expect(meBalance?.netCents).toBe(2500);
    });

    it("attributes the optimistic delete to the viewer before the RPC resolves", async () => {
      const detail = {
        expense: {
          id: "exp-1",
          groupId: "g1",
          creatorId: ME.id,
          status: "active" as const,
          currentVersionNo: 1,
          occurredOn: "2026-01-02",
          createdAt: "2026-01-02T00:00:00.000Z",
          deletedAt: null,
          deletedBy: null,
        },
        current: {
          expenseId: "exp-1",
          versionNo: 1,
          authorId: ME.id,
          createdAt: "2026-01-02T00:00:00.000Z",
          ...HEADER,
          payload: PAYLOAD,
          changeSummary: null,
        },
        versions: [],
        participants: [],
        group: { id: "g1", name: "Viagem", kind: "group" as const },
      };

      useAppStore.setState({ hydrated: true, me: ME, expenseDetails: { "exp-1": detail } });

      const { promise: pendingRpc, resolve: resolveRpc } = Promise.withResolvers<MutationAck>();
      vi.mocked(rpc).mockImplementationOnce(() => pendingRpc);

      const pending = deleteExpense("exp-1");

      const expense = useAppStore.getState().expenseDetails["exp-1"]?.expense;
      expect(expense?.status).toBe("deleted");
      expect(expense?.deletedBy).toBe(ME.id);
      expect(expense?.deletedAt).toEqual(expect.any(String));

      resolveRpc({ groupId: "g1", ledgerVersion: 2, eventId: 60 });
      await pending;
    });

    it("clears the optimistic restore attribution and restores it verbatim on rollback", async () => {
      const deletedAt = "2026-01-03T00:00:00.000Z";
      const detail = {
        expense: {
          id: "exp-1",
          groupId: "g1",
          creatorId: ME.id,
          status: "deleted" as const,
          currentVersionNo: 1,
          occurredOn: "2026-01-02",
          createdAt: "2026-01-02T00:00:00.000Z",
          deletedAt,
          deletedBy: USER_2.id,
        },
        current: {
          expenseId: "exp-1",
          versionNo: 1,
          authorId: ME.id,
          createdAt: "2026-01-02T00:00:00.000Z",
          ...HEADER,
          payload: PAYLOAD,
          changeSummary: null,
        },
        versions: [],
        participants: [],
        group: { id: "g1", name: "Viagem", kind: "group" as const },
      };

      useAppStore.setState({ hydrated: true, me: ME, expenseDetails: { "exp-1": detail } });

      const { promise: pendingRpc, reject: rejectRpc } = Promise.withResolvers<MutationAck>();
      vi.mocked(rpc).mockImplementationOnce(() => pendingRpc);

      const pending = restoreExpense("exp-1");
      await Promise.resolve();

      const expense = useAppStore.getState().expenseDetails["exp-1"]?.expense;
      expect(expense?.status).toBe("active");
      expect(expense?.deletedBy).toBeNull();
      expect(expense?.deletedAt).toBeNull();

      rejectRpc(new LedgerError("stale_version"));
      await expect(pending).rejects.toBeInstanceOf(LedgerError);

      expect(useAppStore.getState().expenseDetails["exp-1"]).toBe(detail);
      expect(useAppStore.getState().expenseDetails["exp-1"]?.expense.deletedBy).toBe(USER_2.id);
      expect(useAppStore.getState().expenseDetails["exp-1"]?.expense.deletedAt).toBe(deletedAt);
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

    it("keeps the new group's epoch key only after the server accepts the keyed group", async () => {
      const wrap = { epoch: 1, recipientId: ME.id, recipientGeneration: 1, sealed: "\\x00" };
      const commit = vi.fn(async () => {});
      const keyed = { groupId: "g-keyed", wraps: [wrap], proof: { ...PROOF, groupId: "g-keyed" }, commit };
      const pending = { ...keyed, encryptionKey: vi.fn(), sealKeyring: vi.fn() };
      vi.mocked(newGroupKeyring).mockResolvedValueOnce(pending);
      vi.mocked(rpc).mockRejectedValueOnce(new LedgerError("incomplete_wraps"));
      await expect(createGroup("Recusado", [USER_2.id])).rejects.toMatchObject({ code: "incomplete_wraps" });
      expect(commit).not.toHaveBeenCalled();

      vi.mocked(newGroupKeyring).mockResolvedValueOnce(pending);
      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "g-keyed", ledgerVersion: 1, eventId: 5 });
      await createGroup("Aceito", [USER_2.id]);
      expect(rpc).toHaveBeenLastCalledWith(
        "create_group",
        { p_group_id: "g-keyed", p_name: "Aceito", p_member_ids: [USER_2.id], p_wraps: [wrap], ...PROOF_ARGS },
        expect.any(Function),
      );
      expect(commit).toHaveBeenCalledTimes(1);
    });

    it("opens an existing DM without minting keys and mints them only when the server asks", async () => {
      useAppStore.setState({ me: ME });
      const commit = vi.fn(async () => {});
      const wrap = { epoch: 1, recipientId: USER_2.id, recipientGeneration: 1, sealed: "\\x03" };

      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "dm-old", ledgerVersion: 1, eventId: null, created: false });
      await getOrCreateDm(USER_2.id);
      expect(newGroupKeyring).not.toHaveBeenCalled();
      expect(rpc).toHaveBeenLastCalledWith(
        "get_or_create_dm",
        { p_user_id: USER_2.id, p_wraps: null },
        expect.any(Function),
      );

      const dm = { groupId: "dm-new", wraps: [wrap], proof: { ...PROOF, groupId: "dm-new" }, commit,
        encryptionKey: vi.fn(), sealKeyring: vi.fn() };
      vi.mocked(newGroupKeyring).mockResolvedValueOnce(dm);
      vi.mocked(rpc)
        .mockRejectedValueOnce(new LedgerError("keyring_required"))
        .mockResolvedValueOnce({ groupId: "dm-new", ledgerVersion: 1, eventId: 9, created: true });
      await getOrCreateDm(USER_2.id);
      expect(rpc).toHaveBeenLastCalledWith(
        "get_or_create_dm",
        { p_user_id: USER_2.id, p_wraps: [wrap], p_group_id: "dm-new", ...PROOF_ARGS },
        expect.any(Function),
      );
      expect(commit).toHaveBeenCalledTimes(1);
    });

    it("sends the invitee's wraps, or null for a group without a keyring", async () => {
      const wrap = { epoch: 1, recipientId: USER_2.id, recipientGeneration: 2, sealed: "\\x01" };
      vi.mocked(inviteeWraps).mockResolvedValueOnce([wrap]);
      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "g1", ledgerVersion: 1, eventId: 101 });
      await inviteMember("g1", USER_2.id);
      expect(rpc).toHaveBeenLastCalledWith(
        "invite_member",
        { p_group_id: "g1", p_user_id: USER_2.id, p_wraps: [wrap] },
        expect.any(Function),
      );

      vi.mocked(inviteeWraps).mockResolvedValueOnce(null);
      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "g1", ledgerVersion: 1, eventId: 102 });
      await inviteMember("g1", USER_2.id);
      expect(rpc).toHaveBeenLastCalledWith(
        "invite_member",
        { p_group_id: "g1", p_user_id: USER_2.id, p_wraps: null },
        expect.any(Function),
      );
    });

    it("seals the keyring into a new link and hands back its fragment key", async () => {
      useAppStore.setState({ me: ME });
      const linkKey = new Uint8Array(32).fill(7);
      const sealed = Uint8Array.of(1, 2, 3);
      vi.mocked(inviteLinkKeyring).mockResolvedValueOnce({ linkKey, sealed, epoch: 1 });
      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "g1", token: "tok", expiresAt: null, maxUses: null });

      const created = await createInviteLink("g1", "2026-12-01T00:00:00.000Z", null);

      expect(rpc).toHaveBeenLastCalledWith(
        "create_invite_link",
        {
          p_group_id: "g1",
          p_sealed_keyring: toPgBytea(sealed),
          p_expires_at: "2026-12-01T00:00:00.000Z",
          p_max_uses: undefined,
        },
        expect.any(Function),
      );
      expect(created.linkKey).toBe(toBase64Url(linkKey));
      expect(created.sealedAt).toEqual({ groupId: "g1", epoch: 1 });
    });

    it("refuses to mint a link for a group without a keyring, which could never be previewed", async () => {
      useAppStore.setState({ me: ME });

      await expect(createInviteLink("g1", null, null)).rejects.toMatchObject({ code: "keyring_required" });
      expect(rpc).not.toHaveBeenCalledWith("create_invite_link", expect.anything(), expect.anything());
    });

    it.each(["invite", "claim"])("does not return a late %s credential after an account switch", async (kind) => {
      useAppStore.setState({ me: ME });
      vi.mocked(inviteLinkKeyring).mockResolvedValueOnce({ linkKey: new Uint8Array(32), sealed: Uint8Array.of(1), epoch: 1 });
      vi.mocked(rpc).mockImplementationOnce(async () => {
        advanceAuthGeneration();
        return { groupId: "g1", token: "gst1_issued", expiresAt: null, maxUses: null };
      });
      const issued = kind === "invite" ? createInviteLink("g1", null, null)
        : createGuestClaimToken({ guestId: "guest", groupId: "g1" });
      await expect(issued).rejects.toMatchObject({ code: "unauthenticated" });
    });

    it("reads the preview before joining and opens the link's keyring after a fresh join", async () => {
      useAppStore.setState({ hydrated: true });
      const linkKey = toBase64Url(new Uint8Array(32).fill(9));
      const order: string[] = [];
      vi.mocked(rpc).mockImplementation(async (name: string) => {
        order.push(name);
        if (name === "preview_invite_link") {
          return {
            groupName: "Praia",
            memberCount: 2,
            creatorName: "Ana",
            valid: true,
            groupId: "g1",
            currentEpoch: 1,
            sealedKeyring: "\\x0a0b",
          };
        }
        return { groupId: "g1", ledgerVersion: 1, eventId: 5 };
      });

      await joinViaLink("tok123", { linkKey });

      expect(order).toEqual(["preview_invite_link", "join_via_link"]);
      const [ensuredAt] = vi.mocked(ensureSessionAccountKeys).mock.invocationCallOrder;
      const [firstRpcAt] = vi.mocked(rpc).mock.invocationCallOrder;
      expect(ensuredAt).toBeLessThan(firstRpcAt);
      expect(adoptInviteKeyring).toHaveBeenCalledWith({
        groupId: "g1",
        currentEpoch: 1,
        linkKey: fromBase64Url(linkKey),
        sealed: Uint8Array.of(0x0a, 0x0b),
      });
      expect(syncKeyrings).toHaveBeenCalled();
    });

    it("keeps a join whose link keyring cannot be opened, and skips adoption for a current member", async () => {
      useAppStore.setState({ hydrated: true });
      const linkKey = toBase64Url(new Uint8Array(32).fill(4));
      const preview = { groupId: "g1", currentEpoch: 1, sealedKeyring: "\\x0c" };
      const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
      vi.mocked(adoptInviteKeyring).mockRejectedValueOnce(new Error("decrypt_failed"));
      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "g1", ledgerVersion: 1, eventId: 6 });

      await expect(joinViaLink("tok123", { linkKey, preview })).resolves.toMatchObject({ groupId: "g1" });
      expect(consoleError).toHaveBeenCalled();
      consoleError.mockRestore();

      vi.mocked(adoptInviteKeyring).mockClear();
      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "g1", ledgerVersion: 1, eventId: null });
      await joinViaLink("tok123", { linkKey, preview });
      expect(adoptInviteKeyring).not.toHaveBeenCalled();
    });

    it("keeps a join whose preview carries a malformed keyring", async () => {
      useAppStore.setState({ hydrated: true });
      const linkKey = toBase64Url(new Uint8Array(32).fill(5));
      const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "g1", ledgerVersion: 1, eventId: 7 });

      await expect(
        joinViaLink("tok123", { linkKey, preview: { groupId: "g1", currentEpoch: 1, sealedKeyring: "not-bytea" } }),
      ).resolves.toMatchObject({ groupId: "g1" });
      expect(adoptInviteKeyring).not.toHaveBeenCalled();
      expect(consoleError).toHaveBeenCalled();
      consoleError.mockRestore();
    });

    it("leaves the keys alone when the account switched during the join", async () => {
      useAppStore.setState({ hydrated: true });
      const linkKey = toBase64Url(new Uint8Array(32).fill(6));
      vi.mocked(rpc).mockImplementationOnce(async () => {
        advanceAuthGeneration();
        return { groupId: "g1", ledgerVersion: 1, eventId: 8 };
      });

      await expect(joinViaLink("tok123", {
        linkKey, preview: { groupId: "g1", currentEpoch: 1, sealedKeyring: "\\x0d" },
      })).rejects.toMatchObject({ code: "unauthenticated" });

      expect(adoptInviteKeyring).not.toHaveBeenCalled();
      expect(syncKeyrings).not.toHaveBeenCalled();
      expect(refreshGroup).not.toHaveBeenCalled();
    });

    it("does not adopt a claim result when another link replaced it", async () => {
      const credential = { token: "old", linkKey: toBase64Url(new Uint8Array(32).fill(3)) };
      let current = true;
      vi.mocked(rpc).mockImplementationOnce(async () => {
        current = false;
        return { groupId: "g1", expenseId: "bill", ledgerVersion: 1, eventId: 8 };
      });
      await expect(claimGuest(credential, {
        keyring: { groupId: "g1", currentEpoch: 1, sealedKeyring: "\\x07" }, isCurrent: () => current,
      })).rejects.toMatchObject({ code: "unauthenticated" });
      expect(adoptInviteKeyring).not.toHaveBeenCalled();
      expect(refreshGroup).not.toHaveBeenCalled();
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
      await vi.waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));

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
      await vi.waitFor(() => expect(rpc).toHaveBeenCalledTimes(2));
      expect(useAppStore.getState().groups.g1).toBeUndefined();

      failing.reject(new LedgerError("network"));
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
      await vi.waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));

      authState.generation += 1;
      useAppStore.getState().reset();
      failing.reject(new LedgerError("unauthenticated"));

      await expect(leaving).rejects.toThrow();
      expect(useAppStore.getState().groups).toEqual({});
      expect(refreshGroup).not.toHaveBeenCalled();
    });

    it("refuses to leave on a confirmed nonzero net or a failed read, before any request", async () => {
      const snapshot = makeGroupSnapshot("g1");
      useAppStore.setState({ hydrated: true, me: ME, groups: { g1: snapshot }, groupOrder: ["g1"] });
      vi.mocked(requireReadyLedger).mockResolvedValueOnce(ledgerWithNets({ [ME.id]: -500, [USER_2.id]: 500 }));

      await expect(leaveGroup("g1")).rejects.toMatchObject({ code: "outstanding_balance" });
      vi.mocked(requireReadyLedger).mockRejectedValueOnce(new LedgerError("network"));
      await expect(leaveGroup("g1")).rejects.toMatchObject({ code: "network" });

      expect(rpc).not.toHaveBeenCalled();
      expect(useAppStore.getState().groups.g1).toBe(snapshot);
    });

    it("reads a member's confirmed net, never guesses one after a failed read, and keeps an unsettled member", async () => {
      useAppStore.setState({ hydrated: true, me: ME, groups: { g1: makeGroupSnapshot("g1") }, groupOrder: ["g1"] });
      const nets = ledgerWithNets({ [ME.id]: -300, [USER_2.id]: 300 });

      vi.mocked(requireReadyLedger).mockResolvedValueOnce(nets);
      await expect(readGroupNetForConsent("g1", USER_2.id)).resolves.toEqual({ netCents: 300 });
      vi.mocked(requireReadyLedger).mockRejectedValueOnce(new LedgerError("network"));
      await expect(readGroupNetForConsent("g1", USER_2.id)).resolves.toEqual({ netCents: null });
      vi.mocked(requireReadyLedger).mockResolvedValueOnce(nets);
      await expect(removeMember("g1", USER_2.id)).rejects.toMatchObject({ code: "outstanding_balance" });
      expect(rpc).not.toHaveBeenCalled();
    });

    it("blocks archive and delete locally when the confirmed fold shows a balance", async () => {
      const snapshot = makeGroupSnapshot("g1");
      useAppStore.setState({ me: ME, groups: { g1: snapshot }, groupOrder: ["g1"] });
      const owed = ledgerWithNets({ [ME.id]: 400, [USER_2.id]: -400 });

      vi.mocked(requireReadyLedger).mockResolvedValueOnce(owed);
      await expect(archiveGroup("g1")).rejects.toMatchObject({ code: "outstanding_balance" });
      vi.mocked(requireReadyLedger).mockResolvedValueOnce(owed);
      await expect(deleteGroup("g1")).rejects.toMatchObject({ code: "outstanding_balance" });

      expect(rpc).not.toHaveBeenCalled();
      expect(useAppStore.getState().groups.g1).toBe(snapshot);
    });

    it("nudges only a debtor who owes the viewer, read from the confirmed fold", async () => {
      useAppStore.setState({ me: ME, groups: { g1: makeGroupSnapshot("g1") }, groupOrder: ["g1"] });
      await expect(sendNudge("g1", USER_2.id)).rejects.toMatchObject({ code: "no_debt" });
      expect(rpc).not.toHaveBeenCalled();

      vi.mocked(requireReadyLedger).mockResolvedValueOnce(ledgerWithNets({ [ME.id]: 400, [USER_2.id]: -400 }));
      const ack = { groupId: "g1", ledgerVersion: 2, eventId: null };
      vi.mocked(rpc).mockResolvedValueOnce(ack);
      await expect(sendNudge("g1", USER_2.id)).resolves.toEqual({ ack, delivery: "suppressed" });
      expect(rpc).toHaveBeenCalledWith("send_nudge", { p_group_id: "g1", p_user_id: USER_2.id }, expect.any(Function));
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
      await vi.waitFor(() => expect(useAppStore.getState().groups.g1?.archivedAt).not.toBeNull());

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
      await vi.waitFor(() => expect(useAppStore.getState().groups.g1?.archivedAt).not.toBeNull());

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

      await joinViaLink("tok123", {
        linkKey: toBase64Url(new Uint8Array(32).fill(4)),
        preview: { groupId: "g1", currentEpoch: 1, sealedKeyring: "\\x0c" },
      });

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
      const linkKey = new Uint8Array(32).fill(5);
      vi.mocked(inviteLinkKeyring).mockResolvedValueOnce({ linkKey, sealed: Uint8Array.of(5), epoch: 2 });
      vi.mocked(rpc).mockResolvedValueOnce(link);
      const createdLink = await createInviteLink("g1", null, null);
      expect(createdLink).toEqual({ ...link, linkKey: toBase64Url(linkKey), sealedAt: { groupId: "g1", epoch: 2 } });

      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "g1" });
      await deactivateInviteLink("g1");

      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "g1", ledgerVersion: 1, eventId: 104 });
      await joinViaLink("tok123", {
        linkKey: toBase64Url(new Uint8Array(32).fill(4)),
        preview: { groupId: "g1", currentEpoch: 1, sealedKeyring: "\\x0c" },
      });

      const updatedMe = { ...ME, name: "Novo Nome" };
      vi.mocked(rpc).mockResolvedValueOnce(updatedMe);
      const resMe = await updateProfile({ name: "Novo Nome" });
      expect(resMe.name).toBe("Novo Nome");
      expect(useAppStore.getState().me?.name).toBe("Novo Nome");
    });

    it("looks up user through the route boundary, issues and claims guest token, and manages vendor charges", async () => {
      const fetchMock = vi.fn<typeof fetch>(async () => new Response("{}", { status: 200 }));
      const found = { ...USER_2, key: null };
      fetchMock.mockResolvedValueOnce(
        new Response(JSON.stringify({ profile: found }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
      globalThis.fetch = fetchMock;
      const user = await lookupUserByHandle("amigo");
      expect(user).toEqual(found);
      expect(fetchMock).toHaveBeenCalledWith("/api/users/lookup?handle=amigo");

      useAppStore.setState({ me: ME });
      vi.mocked(rpc).mockResolvedValueOnce({ token: "gst1_abc", expiresAt: "2026-09-18T00:00:00Z" });
      const issued = await createGuestClaimToken({ guestId: "guest-1", groupId: "g1" });
      expect(issued).toEqual({ token: "gst1_abc", expiresAt: "2026-09-18T00:00:00Z", linkKey: null, sealedAt: null });

      const linkKey = new Uint8Array(32).fill(3);
      vi.mocked(inviteLinkKeyring).mockResolvedValueOnce({ linkKey, sealed: Uint8Array.of(7), epoch: 3 });
      vi.mocked(rpc).mockResolvedValueOnce({ token: "gst1_def", expiresAt: "2026-09-18T00:00:00Z" });
      const keyed = await createGuestClaimToken({ guestId: "guest-2", groupId: "g1" });
      expect(rpc).toHaveBeenLastCalledWith(
        "create_guest_claim_token",
        { p_guest_id: "guest-2", p_sealed_keyring: toPgBytea(Uint8Array.of(7)) },
        expect.any(Function),
      );
      expect(keyed.linkKey).toBe(toBase64Url(linkKey));
      expect(keyed.sealedAt).toEqual({ groupId: "g1", epoch: 3 });

      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "g1", ledgerVersion: 1, eventId: 105 });
      await claimGuest({ token: "token-abc", linkKey: null }, { keyring: null });
      expect(ensureSessionAccountKeys).toHaveBeenCalled();
      expect(adoptInviteKeyring).not.toHaveBeenCalled();

      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "g1", ledgerVersion: 2, eventId: 106 });
      await claimGuest(
        { token: "token-def", linkKey: toBase64Url(linkKey) },
        { keyring: { groupId: "g1", currentEpoch: 1, sealedKeyring: "\\x07" } },
      );
      expect(adoptInviteKeyring).toHaveBeenCalledWith({
        groupId: "g1",
        currentEpoch: 1,
        linkKey,
        sealed: Uint8Array.of(7),
      });
      expect(syncKeyrings).toHaveBeenCalled();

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

      useAppStore.setState({ me: ME, groups: { g1: makeGroupSnapshot("g1") }, groupOrder: ["g1"] });
      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "g1", ledgerVersion: 1, eventId: 106 });
      await removeMember("g1", USER_2.id);
      expect(rotateGroupIfRequired).toHaveBeenCalledWith("g1");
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
      const found = { ...USER_2, key: null };
      stubRoute(routeResponse(200, { profile: found }));

      await expect(lookupUserByHandle("  Amigo  ")).resolves.toEqual(found);
      expect(globalThis.fetch).toHaveBeenCalledWith("/api/users/lookup?handle=%20%20Amigo%20%20");
    });

    it("remembers a late answer's key under the generation the lookup started in", async () => {
      const found = { ...USER_2, key: null };
      const startedIn = authState.generation;
      globalThis.fetch = vi.fn(async () => {
        advanceAuthGeneration();
        return routeResponse(200, { profile: found });
      });

      await lookupUserByHandle("amigo");

      expect(rememberContactKey).toHaveBeenCalledExactlyOnceWith(found.id, null, startedIn);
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
