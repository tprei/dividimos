import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { MutationAck } from "@/ledger/domain/mutation-ack";
import type { Me, Person } from "@/people/domain/person";
import { useAppStore } from "@/store/app-store";
import { useKeyStore } from "@/keys/application/keys-store";
import { rpc, rpcVoid } from "@/shared/backend/rpc";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import { loadGroup } from "@/groups/application/load-group";
import { loadCharges } from "@/settlements/application/load-charges";
import { ensureSessionAccountKeys } from "@/keys/application/unlock-account";
import { adoptInviteKeyring, inviteeWraps, inviteLinkKeyring } from "@/keys/application/share-group-key";
import { newGroupKeyring, rotateGroupIfRequired } from "@/keys/application/rotate-group-key";
import { rememberContactKey } from "@/keys/application/trusted-keys";
import { loadGroupKeys } from "@/keys/application/load-group-keys";
import { fromBase64Url, toBase64Url, toPgBytea } from "@/shared/kernel/bytes";
import { generateSymmetricKeyBytes, importAeadKey } from "@/keys/infrastructure/encryption";
import type { ChargeWire } from "@/settlements/infrastructure/charge-wire";
import type { UnlockedAccount } from "@/keys/infrastructure/key-storage";
import { sealCharge } from "@/settlements/infrastructure/charge-format";
import { foldKey } from "@/ledger/domain/nets";
import { emptyGroupLedgerState, type GroupLedgerState } from "@/ledger/domain/fold";
import type * as LedgerReadContext from "@/ledger/application/ready-ledger";
import type * as InviteKeyring from "@/keys/infrastructure/invite-keyring";
import { openInviteKeyring } from "@/keys/infrastructure/invite-keyring";
import { credentialsFromInviteSecret } from "@/keys/infrastructure/invite-secret";
import type * as SealedGroupProfile from "@/groups/application/group-profile";
import { requireReadyLedger } from "@/ledger/application/ready-ledger";
import { markRead } from "@/conversations/application/mark-read";
import { notify } from "@/notifications/application/announce-event";
import {
  cancelCharge,
  clearPendingChargeCancellations,
  confirmCharge,
  retryPendingChargeCancellations,
  recordCharge,
} from "@/settlements/application/charge-someone";
import { findPersonByHandle } from "@/groups/application/find-person";
import { updateProfile } from "@/account/application/update-profile";
import { dmErrorMessage, startDirectMessage } from "@/groups/application/start-direct-message";
import { sendNudge } from "@/settlements/application/nudge";
import { joinByLink } from "@/groups/application/join-by-link";
import { createInviteLink, deactivateInviteLink } from "@/groups/application/share-invite-link";
import { archiveGroup, unarchiveGroup } from "@/groups/application/archive-group";
import { deleteGroup } from "@/groups/application/delete-group";
import { removeMember } from "@/groups/application/remove-member";
import { leaveGroup } from "@/groups/application/leave-group";
import { acceptInvitation, declineInvitation } from "@/groups/application/answer-invitation";
import { inviteMember } from "@/groups/application/invite-member";
import { createGroup } from "@/groups/application/create-group";
import { currentSession, startNewSession } from "@/shared/backend/session";

vi.mock("@/shared/backend/rpc", () => ({
  rpc: vi.fn(),
  rpcVoid: vi.fn(),
  getSupabase: vi.fn(),
}));

vi.mock("@/groups/application/load-group", () => ({
  loadGroup: vi.fn(async () => {}),
}));
vi.mock("@/settlements/application/load-charges", () => ({
  loadCharges: vi.fn(async () => {}),
}));
vi.mock("@/expenses/application/load-expenses", () => ({
  loadMoreExpenses: vi.fn(async () => {}),
}));
vi.mock("@/shell/application/load-activity", () => ({
  loadActivity: vi.fn(async () => {}),
}));
vi.mock("@/conversations/application/load-conversation", () => ({
  loadConversation: vi.fn(async () => {}),
}));

vi.mock("@/keys/application/rotate-group-key", () => ({
  newGroupKeyring: vi.fn(async (input: { groupId: string }) => ({
    groupId: input.groupId,
    wraps: [],
    proof: { commitment: new Uint8Array(32), signature: new Uint8Array(64), creatorGeneration: 1 },
    encryptionKey: vi.fn(),
    commit: async () => {},
  })),
  withCurrentEpoch: (_groupId: string, write: () => Promise<unknown>) => write(),
  rotateGroupIfRequired: vi.fn(async () => false),
}));
vi.mock("@/keys/application/unlock-account", () => ({
  ensureSessionAccountKeys: vi.fn(async () => {}),
  sessionUserId: vi.fn(async () => VENDOR_USER_ID),
}));
vi.mock("@/keys/application/load-group-keys", () => ({
  loadGroupKeys: vi.fn(async () => {}),
  currentEpochKey: vi.fn(async () => {
    throw new RequestError("group_locked");
  }),
}));
vi.mock("@/keys/application/share-group-key", () => ({
  inviteeWraps: vi.fn(),
  inviteLinkKeyring: vi.fn(),
  adoptInviteKeyring: vi.fn(async () => {}),
}));
vi.mock("@/keys/application/trusted-keys", () => ({
  rememberContactKey: vi.fn(),
}));

vi.mock("@/groups/application/group-profile", async (importOriginal) => ({
  ...(await importOriginal<typeof SealedGroupProfile>()),
  sealCreationProfile: vi.fn(async () => new Uint8Array([1])),
  sealInviteCapsule: vi.fn(async () => ({ ct: new Uint8Array([9]), epoch: 1, revision: 1 })),
  openInviteCapsule: vi.fn(async () => ({ v: 1, name: "Praia", avatar: { kind: "initials" } })),
}));

vi.mock("@/keys/infrastructure/invite-keyring", async (importOriginal) => ({
  ...(await importOriginal<typeof InviteKeyring>()),
  openInviteKeyring: vi.fn(async () => [{ epoch: 1 }]),
}));

vi.mock("@/ledger/application/ready-ledger", async (importOriginal) => ({
  ...(await importOriginal<typeof LedgerReadContext>()),
  requireReadyLedger: vi.fn(async (groupId: string) => emptyGroupLedgerState(groupId)),
}));

const ME: Me = {
  id: "user-me",
  handle: "me_user",
  name: "Eu Mesmo",
  avatarUrl: null,
  isBot: false,
  email: "me@example.com",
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

const USER_2: Person = {
  id: "user-2",
  handle: "amigo",
  name: "Amigo",
  avatarUrl: null,
  isBot: false,
};

const VENDOR_USER_ID = "5d8c2f7e-1a3b-4c6d-8e9f-0a1b2c3d4e5f";
const CHARGE_ID = "3f9a6c2e-5b7d-4e1f-8a2c-9d0e1f2a3b4c";
const REUSED_CHARGE_ID = "b4e2d1c0-7a6f-4e3d-9c8b-1a2b3c4d5e6f";
const LIMITED_CHARGE_ID = "c5f3e2d1-8b7a-4f4e-8d9c-2b3c4d5e6f70";
const LOCKED_CHARGE_ID = "d6a4f3e2-9c8b-4a5f-9e0d-3c4d5e6f7081";

async function unlockVendorAccount(): Promise<UnlockedAccount> {
  const key = await importAeadKey(generateSymmetricKeyBytes());
  const account: UnlockedAccount = {
    userId: VENDOR_USER_ID,
    generation: 1,
    identityPublicRaw: new Uint8Array(32),
    encryptionPublicRaw: new Uint8Array(32),
    signingKey: key,
    decryptionKey: key,
    selfDataKey: key,
    vendorDataKey: key,
    receiptDigestKey: new Uint8Array(32),
  };
  useKeyStore.setState({ account });
  return account;
}

async function sealedVendorWire(
  account: UnlockedAccount,
  amountCents: number,
  description: string | null,
  id = CHARGE_ID,
): Promise<ChargeWire> {
  const ct = await sealCharge({ account, id, value: { v: 1, amountCents, description } });
  return {
    id,
    userId: account.userId,
    generation: account.generation,
    ct: toPgBytea(ct),
    status: "pending",
    createdAt: "2026-01-01T00:00:00.000Z",
    confirmedAt: null,
  };
}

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
    formerGuests: [],
    formerMembers: [],
  };
}

function ledgerWithNets(nets: Record<string, number>): GroupLedgerState {
  const state = emptyGroupLedgerState("g1");
  for (const [userId, net] of Object.entries(nets)) state.rawNets.set(foldKey("user", userId), net);
  return state;
}

describe("mutations", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.getState().reset();
    useKeyStore.getState().reset();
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
        activity: { items: [], oldestId: null, complete: false, readIds: [], dismissedIds: [] },
        conversations: {},
        lastBootstrapAt: "2026-01-01T00:00:00.000Z",
      });
    }

    it("retries the reconcile after failed refreshes and stops once one succeeds", async () => {
      seedGroup();
      vi.mocked(rpc).mockRejectedValueOnce(new Error("invalid_wire"));
      vi.mocked(loadGroup)
        .mockRejectedValueOnce(new Error("flap"))
        .mockRejectedValueOnce(new Error("flap"))
        .mockResolvedValueOnce(undefined);

      await expect(unarchiveGroup("g1")).rejects.toThrow("invalid_wire");
      expect(loadGroup).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(500);
      expect(loadGroup).toHaveBeenCalledTimes(2);

      await vi.advanceTimersByTimeAsync(1000);
      expect(loadGroup).toHaveBeenCalledTimes(3);

      await vi.advanceTimersByTimeAsync(10_000);
      expect(loadGroup).toHaveBeenCalledTimes(3);
    });

    it("stops after the attempt cap when every refresh fails", async () => {
      seedGroup();
      vi.mocked(rpc).mockRejectedValueOnce(new Error("invalid_wire"));
      vi.mocked(loadGroup)
        .mockRejectedValueOnce(new Error("down"))
        .mockRejectedValueOnce(new Error("down"))
        .mockRejectedValueOnce(new Error("down"))
        .mockRejectedValueOnce(new Error("down"));

      await expect(unarchiveGroup("g1")).rejects.toThrow("invalid_wire");

      await vi.advanceTimersByTimeAsync(60_000);
      expect(loadGroup).toHaveBeenCalledTimes(4);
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
        activity: { items: [], oldestId: null, complete: false, readIds: [], dismissedIds: [] },
        conversations: {},
        lastBootstrapAt: "2026-01-01T00:00:00.000Z",
      });

      expect(useAppStore.getState().groups.g1?.unreadCount).toBe(3);

      vi.mocked(rpcVoid).mockRejectedValueOnce(new Error("failed"));
      await expect(markRead("g1", "message-3")).rejects.toThrow("failed");
      expect(useAppStore.getState().groups.g1?.unreadCount).toBe(3);
      expect(loadGroup).toHaveBeenCalledWith("g1");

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
    type TestWrap = { epoch: number; recipientId: string; recipientGeneration: number; sealed: string };
    // Each attempt gets its own keyring, so a retry carries the wraps it was rebuilt with.
    function keyringWithWrap(wrap: TestWrap, commit: () => Promise<void>) {
      return async (input: { groupId: string }) => ({
        groupId: input.groupId,
        wraps: [wrap],
        proof: { ...PROOF, groupId: input.groupId },
        commit,
        encryptionKey: vi.fn(),
        sealKeyring: vi.fn(),
      });
    }

    it("creates group and awaits loadGroup", async () => {
      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "new-g", ledgerVersion: 1, eventId: 100 });
      const ack = await createGroup("Novo Grupo", "form-1");
      expect(ack.groupId).toBe("new-g");
      expect(loadGroup).toHaveBeenCalledWith("new-g");
    });

    it("keeps the new group's epoch key only after the server accepts the keyed group", async () => {
      const wrap = { epoch: 1, recipientId: ME.id, recipientGeneration: 1, sealed: "\\x00" };
      const commit = vi.fn(async () => {});
      const keyed = { groupId: "g-keyed", wraps: [wrap], proof: { ...PROOF, groupId: "g-keyed" }, commit };
      const pending = { ...keyed, encryptionKey: vi.fn(), sealKeyring: vi.fn() };
      vi.mocked(newGroupKeyring).mockResolvedValueOnce(pending).mockResolvedValueOnce(pending);
      vi.mocked(rpc)
        .mockRejectedValueOnce(new RequestError("incomplete_wraps"))
        .mockRejectedValueOnce(new RequestError("incomplete_wraps"));
      await expect(createGroup("Recusado", "form-2")).rejects.toMatchObject({ code: "incomplete_wraps" });
      expect(rpc).toHaveBeenCalledTimes(2);
      expect(commit).not.toHaveBeenCalled();

      vi.mocked(newGroupKeyring).mockResolvedValueOnce(pending);
      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "g-keyed", ledgerVersion: 1, eventId: 5 });
      await createGroup("Aceito", "form-2");
      expect(rpc).toHaveBeenLastCalledWith(
        "create_group",
        {
          p_group_id: "g-keyed",
          p_profile_ct: toPgBytea(new Uint8Array([1])),
          p_member_ids: [],
          p_wraps: [wrap],
          ...PROOF_ARGS,
        },
        expect.any(Function),
      );
      expect(commit).toHaveBeenCalledTimes(1);
    });

    it("rebuilds the wraps once when a member rekeyed before create_group", async () => {
      const stale = { epoch: 1, recipientId: USER_2.id, recipientGeneration: 1, sealed: "\\x0a" };
      const fresh = { epoch: 1, recipientId: USER_2.id, recipientGeneration: 2, sealed: "\\x0b" };
      const staleCommit = vi.fn(async () => {});
      const freshCommit = vi.fn(async () => {});
      vi.mocked(newGroupKeyring)
        .mockImplementationOnce(keyringWithWrap(stale, staleCommit))
        .mockImplementationOnce(keyringWithWrap(fresh, freshCommit));
      vi.mocked(rpc)
        .mockRejectedValueOnce(new RequestError("incomplete_wraps"))
        .mockResolvedValueOnce({ groupId: "new-g", ledgerVersion: 1, eventId: 6 });

      const ack = await createGroup("Novo Grupo", "form-3");

      const [first, second] = vi.mocked(newGroupKeyring).mock.calls.map(([input]) => input.groupId);
      expect(second).toBe(first);
      expect(rpc).toHaveBeenLastCalledWith(
        "create_group",
        expect.objectContaining({ p_group_id: first, p_wraps: [fresh] }),
        expect.any(Function),
      );
      expect(staleCommit).not.toHaveBeenCalled();
      expect(freshCommit).toHaveBeenCalledTimes(1);
      expect(ack.groupId).toBe("new-g");
    });

    it("opens an existing DM without minting keys and mints them only when the server asks", async () => {
      useAppStore.setState({ me: ME });
      const commit = vi.fn(async () => {});
      const wrap = { epoch: 1, recipientId: USER_2.id, recipientGeneration: 1, sealed: "\\x03" };

      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "dm-old", ledgerVersion: 1, eventId: null, created: false });
      await startDirectMessage(USER_2.id);
      expect(newGroupKeyring).not.toHaveBeenCalled();
      expect(rpc).toHaveBeenLastCalledWith(
        "get_or_create_dm",
        { p_user_id: USER_2.id, p_wraps: null },
        expect.any(Function),
      );

      const dm = {
        groupId: "dm-new",
        wraps: [wrap],
        proof: { ...PROOF, groupId: "dm-new" },
        commit,
        encryptionKey: vi.fn(),
        sealKeyring: vi.fn(),
      };
      vi.mocked(newGroupKeyring).mockResolvedValueOnce(dm);
      vi.mocked(rpc)
        .mockRejectedValueOnce(new RequestError("keyring_required"))
        .mockResolvedValueOnce({ groupId: "dm-new", ledgerVersion: 1, eventId: 9, created: true });
      await startDirectMessage(USER_2.id);
      expect(rpc).toHaveBeenLastCalledWith(
        "get_or_create_dm",
        { p_user_id: USER_2.id, p_wraps: [wrap], p_group_id: "dm-new", ...PROOF_ARGS },
        expect.any(Function),
      );
      expect(commit).toHaveBeenCalledTimes(1);
    });

    it("rebuilds a new DM's wraps once when a member rekeyed before get_or_create_dm", async () => {
      useAppStore.setState({ me: ME });
      const stale = { epoch: 1, recipientId: USER_2.id, recipientGeneration: 1, sealed: "\\x0c" };
      const fresh = { epoch: 1, recipientId: USER_2.id, recipientGeneration: 2, sealed: "\\x0d" };
      const staleCommit = vi.fn(async () => {});
      const freshCommit = vi.fn(async () => {});
      vi.mocked(newGroupKeyring)
        .mockImplementationOnce(keyringWithWrap(stale, staleCommit))
        .mockImplementationOnce(keyringWithWrap(fresh, freshCommit));
      vi.mocked(rpc)
        .mockRejectedValueOnce(new RequestError("keyring_required"))
        .mockRejectedValueOnce(new RequestError("incomplete_wraps"))
        .mockResolvedValueOnce({ groupId: "dm-new", ledgerVersion: 1, eventId: 10, created: true });

      const dm = await startDirectMessage(USER_2.id);

      const [first, second] = vi.mocked(newGroupKeyring).mock.calls.map(([input]) => input.groupId);
      expect(second).toBe(first);
      expect(rpc).toHaveBeenLastCalledWith(
        "get_or_create_dm",
        expect.objectContaining({ p_user_id: USER_2.id, p_wraps: [fresh], p_group_id: first }),
        expect.any(Function),
      );
      expect(staleCommit).not.toHaveBeenCalled();
      expect(freshCommit).toHaveBeenCalledTimes(1);
      expect(dm).toEqual({ groupId: "dm-new", created: true });
    });

    it("sends the invitee's wraps", async () => {
      const wrap = { epoch: 1, recipientId: USER_2.id, recipientGeneration: 2, sealed: "\\x01" };
      vi.mocked(inviteeWraps).mockResolvedValueOnce([wrap]);
      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "g1", ledgerVersion: 1, eventId: 101 });
      await inviteMember("g1", USER_2.id);
      expect(rpc).toHaveBeenLastCalledWith(
        "invite_member",
        { p_group_id: "g1", p_user_id: USER_2.id, p_wraps: [wrap] },
        expect.any(Function),
      );
    });

    it("rebuilds the invitee's wraps once when the group rotated before invite_member", async () => {
      const epochOne = { epoch: 1, recipientId: USER_2.id, recipientGeneration: 2, sealed: "\\x04" };
      const epochTwo = { epoch: 2, recipientId: USER_2.id, recipientGeneration: 2, sealed: "\\x05" };
      vi.mocked(inviteeWraps).mockResolvedValueOnce([epochOne]).mockResolvedValueOnce([epochOne, epochTwo]);
      vi.mocked(rpc)
        .mockRejectedValueOnce(new RequestError("incomplete_wraps"))
        .mockResolvedValueOnce({ groupId: "g1", ledgerVersion: 1, eventId: 102 });

      await inviteMember("g1", USER_2.id);

      expect(loadGroupKeys).toHaveBeenCalledTimes(1);
      expect(inviteeWraps).toHaveBeenCalledTimes(2);
      expect(rpc).toHaveBeenLastCalledWith(
        "invite_member",
        { p_group_id: "g1", p_user_id: USER_2.id, p_wraps: [epochOne, epochTwo] },
        expect.any(Function),
      );
    });

    it("refuses to invite a member without a visible group epoch", async () => {
      vi.mocked(inviteeWraps).mockRejectedValueOnce(new RequestError("keyring_required"));

      await expect(inviteMember("g1", USER_2.id)).rejects.toMatchObject({ code: "keyring_required" });
      expect(rpc).not.toHaveBeenCalled();
      expect(loadGroup).not.toHaveBeenCalled();
    });

    it("seals the keyring into a new link and hands back the secret it was made from", async () => {
      useAppStore.setState({ me: ME });
      const sealed = Uint8Array.of(1, 2, 3);
      vi.mocked(inviteLinkKeyring).mockResolvedValueOnce({ linkKey: new Uint8Array(32), sealed, epoch: 1 });
      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "g1", token: "tok", expiresAt: null, maxUses: null });

      const created = await createInviteLink("g1", "2026-12-01T00:00:00.000Z", null);

      const { token, key } = await credentialsFromInviteSecret(created.linkKey);
      expect(inviteLinkKeyring).toHaveBeenLastCalledWith("g1", key);
      expect(rpc).toHaveBeenLastCalledWith(
        "create_invite_link",
        {
          p_group_id: "g1",
          p_token: token,
          p_sealed_keyring: toPgBytea(sealed),
          p_profile_preview_ct: toPgBytea(new Uint8Array([9])),
          p_profile_epoch: 1,
          p_profile_revision: 1,
          p_expires_at: "2026-12-01T00:00:00.000Z",
          p_max_uses: undefined,
        },
        expect.any(Function),
      );
      expect(created.sealedAt).toEqual({ groupId: "g1", epoch: 1 });
    });

    it("refuses to mint a link without a visible group epoch", async () => {
      useAppStore.setState({ me: ME });
      vi.mocked(inviteLinkKeyring).mockRejectedValueOnce(new RequestError("keyring_required"));

      await expect(createInviteLink("g1", null, null)).rejects.toMatchObject({ code: "keyring_required" });
      expect(rpc).not.toHaveBeenCalled();
    });

    it("does not return a late invite credential after an account switch", async () => {
      useAppStore.setState({ me: ME });
      vi.mocked(inviteLinkKeyring).mockResolvedValueOnce({
        linkKey: new Uint8Array(32),
        sealed: Uint8Array.of(1),
        epoch: 1,
      });
      vi.mocked(rpc).mockImplementationOnce(async () => {
        startNewSession();
        return { groupId: "g1", token: "gst1_issued", expiresAt: null, maxUses: null };
      });
      const issued = createInviteLink("g1", null, null);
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
            profilePreview: { epoch: 1, revision: 1, ct: "\\x00" },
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

      await joinByLink("tok123", { linkKey });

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
      expect(loadGroupKeys).toHaveBeenCalled();
    });

    it("asks about a short link and joins with the token its secret makes, not with the code in its path", async () => {
      useAppStore.setState({ hydrated: true });
      const secret = "AAECAwQFBgcICQoLDA0ODw";
      const { token, key } = await credentialsFromInviteSecret(secret);
      vi.mocked(rpc).mockImplementation(async (name: string) =>
        name === "join_via_link"
          ? { groupId: "g1", ledgerVersion: 1, eventId: 5 }
          : {
              valid: true,
              groupId: "g1",
              currentEpoch: 1,
              sealedKeyring: "\\x0a0b",
              profilePreview: { epoch: 1, revision: 1, ct: "\\x00" },
            },
      );

      await joinByLink(token.slice(0, 8), { linkKey: secret });

      expect(vi.mocked(rpc).mock.calls.map(([name, args]) => [name, args])).toEqual([
        ["preview_invite_link", { p_token: token, p_preview_version: 1 }],
        ["join_via_link", { p_token: token }],
      ]);
      expect(openInviteKeyring).toHaveBeenCalledWith("g1", key, Uint8Array.of(0x0a, 0x0b));
      expect(adoptInviteKeyring).toHaveBeenCalledWith(expect.objectContaining({ groupId: "g1", linkKey: key }));
    });

    it("refuses a link whose secret belongs to another group's code, before asking the server anything", async () => {
      useAppStore.setState({ hydrated: true });
      const { token: otherToken } = await credentialsFromInviteSecret("_____________________w");
      vi.mocked(rpc).mockImplementation(async (name: string) =>
        name === "join_via_link"
          ? { groupId: "g2", ledgerVersion: 1, eventId: 5 }
          : {
              valid: true,
              groupId: "g2",
              currentEpoch: 1,
              sealedKeyring: "\\x0a0b",
              profilePreview: { epoch: 1, revision: 1, ct: "\\x00" },
            },
      );

      await expect(joinByLink(otherToken.slice(0, 8), { linkKey: "AAECAwQFBgcICQoLDA0ODw" })).rejects.toMatchObject({
        code: "invalid_link",
      });
      expect(rpc).not.toHaveBeenCalled();
    });

    it("keeps a join whose link keyring cannot be opened, and skips adoption for a current member", async () => {
      useAppStore.setState({ hydrated: true });
      const linkKey = toBase64Url(new Uint8Array(32).fill(4));
      const preview = { groupId: "g1", currentEpoch: 1, sealedKeyring: "\\x0c", valid: false, profilePreview: null };
      const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
      vi.mocked(adoptInviteKeyring).mockRejectedValueOnce(new Error("decrypt_failed"));
      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "g1", ledgerVersion: 1, eventId: 6 });

      await expect(joinByLink("tok123", { linkKey, preview })).resolves.toMatchObject({ groupId: "g1" });
      expect(consoleError).toHaveBeenCalled();
      consoleError.mockRestore();

      vi.mocked(adoptInviteKeyring).mockClear();
      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "g1", ledgerVersion: 1, eventId: null });
      await joinByLink("tok123", { linkKey, preview });
      expect(adoptInviteKeyring).not.toHaveBeenCalled();
    });

    it("keeps a join whose preview carries a malformed keyring", async () => {
      useAppStore.setState({ hydrated: true });
      const linkKey = toBase64Url(new Uint8Array(32).fill(5));
      const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "g1", ledgerVersion: 1, eventId: 7 });

      await expect(
        joinByLink("tok123", {
          linkKey,
          preview: { groupId: "g1", currentEpoch: 1, sealedKeyring: "not-bytea", valid: false, profilePreview: null },
        }),
      ).resolves.toMatchObject({ groupId: "g1" });
      expect(adoptInviteKeyring).not.toHaveBeenCalled();
      expect(consoleError).toHaveBeenCalled();
      consoleError.mockRestore();
    });

    it("leaves the keys alone when the account switched during the join", async () => {
      useAppStore.setState({ hydrated: true });
      const linkKey = toBase64Url(new Uint8Array(32).fill(6));
      vi.mocked(rpc).mockImplementationOnce(async () => {
        startNewSession();
        return { groupId: "g1", ledgerVersion: 1, eventId: 8 };
      });

      await expect(
        joinByLink("tok123", {
          linkKey,
          preview: { groupId: "g1", currentEpoch: 1, sealedKeyring: "\\x0d", valid: false, profilePreview: null },
        }),
      ).rejects.toMatchObject({ code: "unauthenticated" });

      expect(adoptInviteKeyring).not.toHaveBeenCalled();
      expect(loadGroupKeys).not.toHaveBeenCalled();
      expect(loadGroup).not.toHaveBeenCalled();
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
        activity: { items: [], oldestId: null, complete: false, readIds: [], dismissedIds: [] },
        conversations: {},
        lastBootstrapAt: "2026-01-01T00:00:00.000Z",
      });

      vi.mocked(inviteeWraps).mockResolvedValueOnce([
        { epoch: 1, recipientId: USER_2.id, recipientGeneration: 2, sealed: "\\x01" },
      ]);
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
      expect(loadGroup).not.toHaveBeenCalled();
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
        activity: { items: [], oldestId: null, complete: false, readIds: [], dismissedIds: [] },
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
        activity: { items: [], oldestId: null, complete: false, readIds: [], dismissedIds: [] },
        conversations: {},
        lastBootstrapAt: "2026-01-01T00:00:00.000Z",
      });

      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "g1" });
      await deleteGroup("g1");
      expect(useAppStore.getState().groups.g1).toBeUndefined();
    });

    it("keeps the group until the server confirms the leave, and after a failure", async () => {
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

      expect(useAppStore.getState().groups.g1).toBe(snapshot);
      expect(useAppStore.getState().groupOrder).toEqual(["g1"]);

      pending.resolve({ groupId: "g1", ledgerVersion: 2, eventId: 106 });
      await leaving;
      expect(useAppStore.getState().groups.g1).toBeUndefined();
      expect(useAppStore.getState().groupOrder).toEqual([]);

      useAppStore.setState({
        hydrated: true,
        me: ME,
        groups: { g1: makeGroupSnapshot("g1") },
        groupOrder: ["g1"],
      });

      const failing = Promise.withResolvers<MutationAck>();
      vi.mocked(rpc).mockImplementationOnce(() => failing.promise);
      const refused = leaveGroup("g1");
      await vi.waitFor(() => expect(rpc).toHaveBeenCalledTimes(2));

      failing.reject(new RequestError("network"));
      await expect(refused).rejects.toMatchObject({ code: "network" });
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

      startNewSession();
      useAppStore.getState().reset();
      failing.reject(new RequestError("unauthenticated"));

      await expect(leaving).rejects.toThrow();
      expect(useAppStore.getState().groups).toEqual({});
      expect(loadGroup).not.toHaveBeenCalled();
    });

    it("refuses to leave on a confirmed nonzero net or a failed read, before any request", async () => {
      const snapshot = makeGroupSnapshot("g1");
      useAppStore.setState({ hydrated: true, me: ME, groups: { g1: snapshot }, groupOrder: ["g1"] });
      vi.mocked(requireReadyLedger).mockResolvedValueOnce(ledgerWithNets({ [ME.id]: -500, [USER_2.id]: 500 }));

      await expect(leaveGroup("g1")).rejects.toMatchObject({ code: "outstanding_balance" });
      vi.mocked(requireReadyLedger).mockRejectedValueOnce(new RequestError("network"));
      await expect(leaveGroup("g1")).rejects.toMatchObject({ code: "network" });

      expect(rpc).not.toHaveBeenCalled();
      expect(useAppStore.getState().groups.g1).toBe(snapshot);
    });

    it("refuses to remove a member with a confirmed balance or after a failed read, before any request", async () => {
      useAppStore.setState({ hydrated: true, me: ME, groups: { g1: makeGroupSnapshot("g1") }, groupOrder: ["g1"] });
      const nets = ledgerWithNets({ [ME.id]: -300, [USER_2.id]: 300 });

      vi.mocked(requireReadyLedger).mockResolvedValueOnce(nets);
      await expect(removeMember("g1", USER_2.id)).rejects.toMatchObject({ code: "outstanding_balance" });
      vi.mocked(requireReadyLedger).mockRejectedValueOnce(new RequestError("network"));
      await expect(removeMember("g1", USER_2.id)).rejects.toMatchObject({ code: "network" });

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
      expect(rpc).toHaveBeenCalledWith("archive_group", { p_group_id: "g1" }, expect.any(Function));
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

      failing.reject(new RequestError("outstanding_balance"));
      await expect(pending).rejects.toMatchObject({ code: "outstanding_balance" });

      const restored = useAppStore.getState().groups.g1;
      expect(restored?.archivedAt).toBeNull();
      expect(restored).toEqual(snapshot);
      expect(loadGroup).toHaveBeenCalledWith("g1");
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

      failing.reject(new RequestError("network"));
      await expect(pending).rejects.toMatchObject({ code: "network" });
      expect(useAppStore.getState().groups.g1?.archivedAt).toBe("2026-09-10T08:00:00.000Z");
      expect(useAppStore.getState().groups.g1).toEqual(snapshot);
      expect(loadGroup).toHaveBeenCalledWith("g1");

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

      startNewSession();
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
      vi.mocked(loadGroup).mockImplementationOnce(async () => {
        order.push("refresh");
      });
      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "g1", ledgerVersion: 1, eventId: 7 });

      await joinByLink("tok123", {
        linkKey: toBase64Url(new Uint8Array(32).fill(4)),
        preview: { groupId: "g1", currentEpoch: 1, sealedKeyring: "\\x0c", valid: false, profilePreview: null },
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

      failing.reject(new RequestError("handle_taken"));
      await expect(rejected).rejects.toThrow();
      expect(useAppStore.getState().me).toEqual({ ...ME, name: "Nome Novo" });
    });

    it("sends the DM invite push even when the overview refresh fails", async () => {
      useAppStore.setState({ me: ME });

      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "dm-1", ledgerVersion: 1, eventId: 77, created: true });
      vi.mocked(loadGroup).mockRejectedValueOnce(new RequestError("not_a_member"));

      await expect(startDirectMessage(USER_2.id)).rejects.toThrow(RequestError);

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
      const dm = await startDirectMessage(USER_2.id);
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
      const existingDm = await startDirectMessage(USER_2.id);
      expect(existingDm).toEqual({ groupId: "dm-1", created: false });
      expect(globalThis.fetch).not.toHaveBeenCalled();

      const link = { groupId: "g1", token: "tok123", expiresAt: null, maxUses: null };
      vi.mocked(inviteLinkKeyring).mockResolvedValueOnce({
        linkKey: new Uint8Array(32),
        sealed: Uint8Array.of(5),
        epoch: 2,
      });
      vi.mocked(rpc).mockResolvedValueOnce(link);
      const createdLink = await createInviteLink("g1", null, null);
      expect(createdLink).toEqual({
        ...link,
        linkKey: expect.stringMatching(/^[\w-]{22}$/),
        sealedAt: { groupId: "g1", epoch: 2 },
      });

      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "g1" });
      await deactivateInviteLink("g1");

      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "g1", ledgerVersion: 1, eventId: 104 });
      await joinByLink("tok123", {
        linkKey: toBase64Url(new Uint8Array(32).fill(4)),
        preview: { groupId: "g1", currentEpoch: 1, sealedKeyring: "\\x0c", valid: false, profilePreview: null },
      });

      const updatedMe = { ...ME, name: "Novo Nome" };
      vi.mocked(rpc).mockResolvedValueOnce(updatedMe);
      const resMe = await updateProfile({ name: "Novo Nome" });
      expect(resMe.name).toBe("Novo Nome");
      expect(useAppStore.getState().me?.name).toBe("Novo Nome");
    });

    it("looks up user through the route boundary and manages vendor charges", async () => {
      const fetchMock = vi.fn<typeof fetch>(async () => new Response("{}", { status: 200 }));
      const found = { ...USER_2, key: null };
      fetchMock.mockResolvedValueOnce(
        new Response(JSON.stringify({ profile: found }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
      globalThis.fetch = fetchMock;
      const user = await findPersonByHandle("amigo");
      expect(user).toEqual(found);
      expect(fetchMock).toHaveBeenCalledWith("/api/users/lookup?handle=amigo");

      const account = await unlockVendorAccount();
      const wire = await sealedVendorWire(account, 500, "Taxa");
      vi.mocked(rpc).mockResolvedValueOnce(wire);
      const rec = await recordCharge({ formId: CHARGE_ID, amountCents: 500, description: "Taxa" });
      expect(rec).toEqual({
        id: CHARGE_ID,
        userId: VENDOR_USER_ID,
        amountCents: 500,
        locked: false,
        description: "Taxa",
        status: "pending",
        createdAt: wire.createdAt,
        confirmedAt: null,
      });

      vi.mocked(rpc).mockResolvedValueOnce({
        ...wire,
        status: "received" as const,
        confirmedAt: "2026-01-01T00:01:00.000Z",
      });
      const conf = await confirmCharge(CHARGE_ID);
      expect(conf.status).toBe("received");
      expect(useAppStore.getState().vendorCharges).toEqual([
        expect.objectContaining({ id: CHARGE_ID, status: "received" }),
      ]);
      expect(loadCharges).toHaveBeenCalledTimes(1);

      useAppStore.setState({ me: ME, groups: { g1: makeGroupSnapshot("g1") }, groupOrder: ["g1"] });
      vi.mocked(rpc).mockResolvedValueOnce({ groupId: "g1", ledgerVersion: 1, eventId: 106 });
      await removeMember("g1", USER_2.id);
      expect(rotateGroupIfRequired).toHaveBeenCalledWith("g1");
    });
    it("cancels a vendor charge through the void RPC and reloads the list", async () => {
      vi.mocked(rpcVoid).mockResolvedValueOnce(undefined);
      await cancelCharge("vc-cancel");
      expect(rpcVoid).toHaveBeenCalledWith("cancel_vendor_charge", { p_charge_id: "vc-cancel", p_wire_version: 1 });
      expect(loadCharges).toHaveBeenCalledTimes(1);
    });

    it("retries a charge with the frozen ciphertext and generation", async () => {
      const account = await unlockVendorAccount();
      const input = { formId: REUSED_CHARGE_ID, amountCents: 700, description: "Jantar" };
      vi.mocked(rpc).mockRejectedValueOnce(new RequestError("network"));
      await expect(recordCharge(input)).rejects.toMatchObject({ code: "network" });

      vi.mocked(rpc).mockResolvedValueOnce(await sealedVendorWire(account, 700, "Jantar", REUSED_CHARGE_ID));
      await recordCharge(input);

      expect(rpc).toHaveBeenCalledTimes(2);
      expect(vi.mocked(rpc).mock.calls[1]).toEqual(vi.mocked(rpc).mock.calls[0]);
    });

    it("forgets a charge refused as rate limited so the next attempt is sealed afresh", async () => {
      const account = await unlockVendorAccount();
      const input = { formId: LIMITED_CHARGE_ID, amountCents: 900, description: null };
      vi.mocked(rpc).mockRejectedValueOnce(new RequestError("charge_rate_limited"));
      await expect(recordCharge(input)).rejects.toMatchObject({ code: "charge_rate_limited" });

      vi.mocked(rpc).mockResolvedValueOnce(await sealedVendorWire(account, 900, null, LIMITED_CHARGE_ID));
      await recordCharge(input);

      expect(rpc).toHaveBeenCalledTimes(2);
      expect(vi.mocked(rpc).mock.calls[1]).not.toEqual(vi.mocked(rpc).mock.calls[0]);
    });

    it("keeps the frozen charge when the account is locked before a retry", async () => {
      const account = await unlockVendorAccount();
      const input = { formId: LOCKED_CHARGE_ID, amountCents: 1200, description: "Almoco" };
      vi.mocked(rpc).mockRejectedValueOnce(new RequestError("network"));
      await expect(recordCharge(input)).rejects.toMatchObject({ code: "network" });

      useKeyStore.setState({ account: null });
      await expect(recordCharge(input)).rejects.toMatchObject({ code: "account_locked" });
      expect(rpc).toHaveBeenCalledTimes(1);

      useKeyStore.setState({ account });
      vi.mocked(rpc).mockResolvedValueOnce(await sealedVendorWire(account, 1200, "Almoco", LOCKED_CHARGE_ID));
      await recordCharge(input);

      expect(rpc).toHaveBeenCalledTimes(2);
      expect(vi.mocked(rpc).mock.calls[1]).toEqual(vi.mocked(rpc).mock.calls[0]);
    });

    it("retains failed cancellation work for an explicit retry", async () => {
      clearPendingChargeCancellations();
      vi.mocked(rpcVoid).mockRejectedValueOnce(new Error("offline"));

      await expect(cancelCharge("vc-retry")).rejects.toThrow("offline");

      vi.mocked(rpcVoid).mockResolvedValueOnce(undefined);
      await retryPendingChargeCancellations();

      expect(rpcVoid).toHaveBeenCalledTimes(2);
      clearPendingChargeCancellations();
    });
    it("drops terminal cancellation failures instead of retrying them", async () => {
      clearPendingChargeCancellations();
      vi.mocked(rpcVoid).mockRejectedValueOnce(new RequestError("charge_already_received"));

      await expect(cancelCharge("vc-terminal")).rejects.toThrow();

      vi.mocked(rpcVoid).mockClear();
      await retryPendingChargeCancellations();
      expect(rpcVoid).not.toHaveBeenCalled();
    });

    it("shares one in-flight cancellation across concurrent drains", async () => {
      clearPendingChargeCancellations();
      vi.mocked(rpcVoid).mockRejectedValueOnce(new Error("offline"));
      await expect(cancelCharge("vc-dedup")).rejects.toThrow("offline");

      const { promise, resolve } = Promise.withResolvers<void>();
      vi.mocked(rpcVoid).mockReturnValueOnce(promise);
      const first = retryPendingChargeCancellations();
      const second = retryPendingChargeCancellations();
      await vi.waitFor(() => expect(rpcVoid).toHaveBeenCalledTimes(2));

      resolve();
      await Promise.all([first, second]);
      expect(rpcVoid).toHaveBeenCalledTimes(2);
    });
  });

  describe("dmErrorMessage", () => {
    it("uses dm-specific copy for member_excluded and the ledger copy otherwise", () => {
      expect(dmErrorMessage(new RequestError("member_excluded"))).toBe(
        "Essa pessoa não está aceitando conversas suas.",
      );

      expect(dmErrorMessage(new RequestError("user_not_found"))).toBe(
        requestErrorMessage(new RequestError("user_not_found")),
      );

      const fallback = requestErrorMessage(new Error("offline"));
      expect(dmErrorMessage(new Error("offline"))).toBe(fallback);
      expect(dmErrorMessage("some string")).toBe(fallback);
    });
  });

  describe("findPersonByHandle", () => {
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

      await expect(findPersonByHandle("  Amigo  ")).resolves.toEqual(found);
      expect(globalThis.fetch).toHaveBeenCalledWith("/api/users/lookup?handle=%20%20Amigo%20%20");
    });

    it("remembers a late answer's key under the generation the lookup started in", async () => {
      const found = { ...USER_2, key: null };
      const startedIn = currentSession();
      globalThis.fetch = vi.fn(async () => {
        startNewSession();
        return routeResponse(200, { profile: found });
      });

      await findPersonByHandle("amigo");

      expect(rememberContactKey).toHaveBeenCalledExactlyOnceWith(found.id, null, startedIn);
    });

    it("cancels a pending lookup without returning an available handle", async () => {
      globalThis.fetch = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => {
        const pending = Promise.withResolvers<Response>();
        init?.signal?.addEventListener("abort", () => pending.reject(new DOMException("Aborted", "AbortError")), {
          once: true,
        });
        return pending.promise;
      });
      const controller = new AbortController();
      const result = findPersonByHandle("amigo", controller.signal);
      const rejected = expect(result).rejects.toMatchObject({ name: "AbortError" });
      controller.abort();
      await rejected;
    });

    it("reads a lookup the transport dropped as a network failure", async () => {
      globalThis.fetch = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("Failed to fetch"));

      await expect(findPersonByHandle("amigo", new AbortController().signal)).rejects.toMatchObject({
        name: "RequestError",
        code: "network",
      });
    });

    it("maps the route's 404 to null, keeping not-found distinct from failure", async () => {
      stubRoute(routeResponse(404, { error: "Usuário não encontrado" }));

      await expect(findPersonByHandle("ghost")).resolves.toBeNull();
    });

    it("throws instead of resolving null when the route rate-limits the caller", async () => {
      stubRoute(routeResponse(429, { error: "Muitas requisições. Tente novamente em alguns segundos." }));

      await expect(findPersonByHandle("amigo")).rejects.toMatchObject({ code: "unknown" });
    });

    it("maps a 401 route answer to the sync unauthenticated code", async () => {
      stubRoute(routeResponse(401, { error: "Não autenticado" }));

      await expect(findPersonByHandle("amigo")).rejects.toMatchObject({
        code: "unauthenticated",
      });
    });

    it("throws a transport failure when the route is unreachable", async () => {
      globalThis.fetch = vi.fn<typeof fetch>().mockRejectedValue(new Error("offline"));

      await expect(findPersonByHandle("amigo")).rejects.toMatchObject({ code: "network" });
    });

    it("throws invalid_wire when a 200 answer carries an unusable profile", async () => {
      stubRoute(routeResponse(200, { profile: { id: "user-2", handle: 42 } }));

      await expect(findPersonByHandle("amigo")).rejects.toMatchObject({ code: "invalid_wire" });
    });
  });
});
