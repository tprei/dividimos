import { beforeEach, describe, expect, it, vi } from "vitest";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { generateIdentityKeyPair, importSigningKey } from "@/keys/infrastructure/signing";
import type { UnlockedAccount } from "@/keys/infrastructure/key-storage";
import type { SealedChatLive } from "@/groups/infrastructure/message-wire";
import { useAppStore } from "@/store/app-store";
import { useKeyStore } from "@/keys/application/keys-store";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { Me } from "@/people/domain/person";
import { RequestError } from "@/shared/kernel/request-error";
import { prepareSealedChatSend } from "./sealed-send";
import { startNewSession } from "@/shared/backend/session";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  sessionUserId: vi.fn(),
  currentEpochKey: vi.fn(),
  epochKey: vi.fn(),
  unlockAccountKeys: vi.fn(),
  requestGroupKeys: vi.fn(),
  recoverEpoch: vi.fn(),
}));
vi.mock("@supabase/ssr", () => ({ createBrowserClient: () => ({ rpc: mocks.rpc }) }));
vi.mock("@/keys/application/unlock-account", () => ({
  sessionUserId: mocks.sessionUserId,
  unlockAccountKeys: mocks.unlockAccountKeys,
}));
vi.mock("@/keys/application/load-group-keys", () => ({
  currentEpochKey: mocks.currentEpochKey,
  requestGroupKeys: mocks.requestGroupKeys,
}));
vi.mock("@/keys/application/epoch-keys", () => ({
  epochKey: mocks.epochKey,
}));
vi.mock("@/keys/application/rotate-group-key", () => ({
  async withCurrentEpoch(groupId: string, write: () => Promise<unknown>) {
    try {
      return await write();
    } catch (error) {
      if (!(error instanceof RequestError) || !["stale_epoch", "epoch_rotation_required"].includes(error.code))
        throw error;
      await mocks.recoverEpoch(groupId, error.code);
      return write();
    }
  },
}));

const SENDER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const GROUP = "33333333-3333-4333-8333-333333333333";
const CLIENT = "44444444-4444-4444-8444-444444444444";
const MESSAGE = "55555555-5555-4555-8555-555555555555";
const DATE = "2026-01-02T00:00:00.000000Z";
const TEXT = "Olá! 🥁";
const ME: Me = {
  id: SENDER,
  name: "Alice",
  handle: "alice",
  avatarUrl: null,
  isBot: false,
  email: "alice@example.com",
  onboarded: true,
  notificationPreferences: {},
};
const GROUP_SNAPSHOT: GroupSnapshot = {
  group: {
    id: GROUP,
    kind: "group",
    name: "Viagem",
    creatorId: SENDER,
    dmUserA: null,
    dmUserB: null,
    ledgerVersion: 1,
    createdAt: DATE,
  },
  dmCounterparty: null,
  dmState: "normal",
  members: [{ groupId: GROUP, userId: SENDER, status: "accepted", invitedBy: null, acceptedAt: DATE, user: ME }],
  balances: [],
  guests: [],
  settlements: [],
  recentExpenses: [],
  lastEventId: 0,
  unreadCount: 0,
  lastMessage: null,
  lastActivityAt: null,
  expenseCount: 0,
  pairwiseEdges: [],
  archivedAt: null,
  financialHistorySharedAt: null,
  formerGuests: [],
  formerMembers: [],
};

type SendArgs = Record<"p_client_id" | "p_group_id" | "p_ct" | "p_commitment" | "p_signature", string> &
  Record<"p_epoch" | "p_sender_generation", number>;

function row(args: SendArgs): SealedChatLive {
  return {
    id: MESSAGE,
    groupId: args.p_group_id,
    clientId: args.p_client_id,
    senderId: SENDER,
    sender: null,
    createdAt: DATE,
    erased: false,
    epoch: args.p_epoch,
    senderGeneration: args.p_sender_generation,
    ct: args.p_ct,
    commitment: args.p_commitment,
    signature: args.p_signature,
  };
}

const reply = (data: unknown) => ({ data, error: null, status: 200 });
const refuse = (message: string, status = 400) => ({ data: null, error: { message }, status });
const prepare = () => prepareSealedChatSend({ groupId: GROUP, clientId: CLIENT, text: TEXT });
const echo = (_method: string, args: SendArgs) => reply(row(args));

let account: UnlockedAccount;
let nextKey: CryptoKey;

beforeEach(async () => {
  startNewSession();
  useAppStore.getState().reset();
  useKeyStore.getState().reset();
  const [identity, first, next] = await Promise.all([
    generateIdentityKeyPair(),
    importAeadKey(new Uint8Array(32).fill(1)),
    importAeadKey(new Uint8Array(32).fill(2)),
  ]);
  nextKey = next;
  account = {
    userId: SENDER,
    generation: 1,
    identityPublicRaw: identity.publicRaw,
    signingKey: await importSigningKey(identity.privatePkcs8),
    decryptionKey: first,
    encryptionPublicRaw: new Uint8Array(32),
    selfDataKey: first,
    receiptDigestKey: new Uint8Array(32),
    vendorDataKey: await importAeadKey(new Uint8Array(32).fill(3)),
  };
  useAppStore.setState({ me: ME, groups: { [GROUP]: GROUP_SNAPSHOT } });
  useKeyStore.setState({ userId: SENDER, account });
  mocks.rpc.mockReset().mockImplementation(echo);
  mocks.sessionUserId.mockReset().mockResolvedValue(SENDER);
  mocks.currentEpochKey.mockReset().mockResolvedValue({ epoch: 1, key: first });
  mocks.epochKey.mockReset().mockResolvedValue(first);
  mocks.unlockAccountKeys.mockReset().mockResolvedValue(undefined);
  mocks.requestGroupKeys.mockReset().mockResolvedValue(undefined);
  mocks.recoverEpoch.mockReset().mockImplementation(() => {
    mocks.currentEpochKey.mockResolvedValue({ epoch: 2, key: next });
  });
});

describe("prepareSealedChatSend", () => {
  it.each([
    ["network", refuse("failed to fetch", 0)],
    ["invalid_wire", reply({})],
    ["unknown", refuse("gateway did not respond", 502)],
  ])("shares a flight and replays exactly one committed fact after %s", async (code, failure) => {
    const facts: SealedChatLive[] = [];
    mocks.rpc.mockImplementation((name: string, args: SendArgs) => {
      expect(name).toBe("send_message");
      const candidate = row(args);
      const existing = facts.find((fact) => fact.clientId === args.p_client_id);
      if (existing)
        return JSON.stringify(candidate) === JSON.stringify(existing) ? reply(existing) : refuse("invalid_argument");
      facts.push(candidate);
      return failure;
    });
    const draft = prepare();
    const first = draft.send();
    expect(draft.send()).toBe(first);
    await expect(first).rejects.toMatchObject({ code });
    mocks.currentEpochKey.mockResolvedValue({ epoch: 2, key: nextKey });
    await expect(draft.send()).resolves.toMatchObject({ id: MESSAGE, clientId: CLIENT, content: TEXT, erased: false });
    expect(mocks.rpc.mock.calls).toHaveLength(2);
    expect(mocks.rpc.mock.calls[1]).toEqual(mocks.rpc.mock.calls[0]);
    expect(mocks.rpc.mock.calls[0][1]).not.toHaveProperty("p_content");
    expect(facts).toHaveLength(1);
    expect(mocks.currentEpochKey).toHaveBeenCalledTimes(1);
    expect(mocks.epochKey).toHaveBeenCalledWith(GROUP, 1);
    expect(mocks.recoverEpoch).not.toHaveBeenCalled();
  });

  it.each(["stale_epoch", "epoch_rotation_required"])(
    "reseals the same client id only after a definite %s",
    async (code) => {
      mocks.rpc.mockReturnValueOnce(refuse(code));
      await expect(prepare().send()).resolves.toMatchObject({
        clientId: CLIENT,
        content: TEXT,
        evidence: { scope: { epoch: 2, senderGeneration: 1 } },
      });
      expect(mocks.recoverEpoch).toHaveBeenCalledExactlyOnceWith(GROUP, code);
      expect(mocks.rpc).toHaveBeenCalledTimes(2);
      const first = mocks.rpc.mock.calls[0][1];
      const second = mocks.rpc.mock.calls[1][1];
      expect(first).toMatchObject({ p_client_id: CLIENT, p_epoch: 1 });
      expect(second).toMatchObject({ p_client_id: CLIENT, p_epoch: 2 });
      expect(second.p_ct).not.toBe(first.p_ct);
      expect(second.p_commitment).not.toBe(first.p_commitment);
      expect(second.p_signature).not.toBe(first.p_signature);
    },
  );

  it("never resends or reseals at the refused epoch when rotation cannot yet advance", async () => {
    mocks.rpc.mockReturnValueOnce(refuse("epoch_rotation_required"));
    mocks.recoverEpoch.mockResolvedValueOnce(undefined);
    const draft = prepare();
    await expect(draft.send()).rejects.toMatchObject({ code: "epoch_rotation_required" });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    await expect(draft.send()).resolves.toMatchObject({ evidence: { scope: { epoch: 2 } } });
    expect(mocks.rpc.mock.calls.map((call) => call[1].p_epoch)).toEqual([1, 2]);
  });

  it("does not send again if membership disappears during rotation", async () => {
    mocks.rpc.mockReturnValueOnce(refuse("epoch_rotation_required"));
    mocks.recoverEpoch.mockImplementationOnce(() => {
      useAppStore.getState().removeGroup(GROUP);
      mocks.currentEpochKey.mockResolvedValue({ epoch: 2, key: nextKey });
    });
    const draft = prepare();
    await expect(draft.send()).rejects.toMatchObject({ code: "not_a_member" });
    useAppStore.setState({ groups: { [GROUP]: GROUP_SNAPSHOT } });
    await expect(draft.send()).rejects.toMatchObject({ code: "not_a_member" });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  it.each([
    { groupId: OTHER },
    { clientId: OTHER },
    { senderId: OTHER },
    { epoch: 2 },
    { senderGeneration: 2 },
    { commitment: `\\x${"5a".repeat(32)}` },
  ])("refuses a validly shaped but foreign acknowledgement (%j) without losing its tuple", async (foreign) => {
    mocks.rpc.mockImplementationOnce((_name: string, args: SendArgs) => reply({ ...row(args), ...foreign }));
    const draft = prepare();
    await expect(draft.send()).rejects.toMatchObject({ code: "invalid_wire" });
    await expect(draft.send()).resolves.toMatchObject({ content: TEXT });
    expect(mocks.rpc.mock.calls[1]).toEqual(mocks.rpc.mock.calls[0]);
  });

  it("accepts a scoped replay tombstone without an old key", async () => {
    mocks.rpc.mockReturnValueOnce(refuse("failed to fetch", 0));
    const draft = prepare();
    await expect(draft.send()).rejects.toMatchObject({ code: "network" });
    mocks.rpc.mockImplementationOnce((_name: string, args: SendArgs) =>
      reply({
        ...row(args),
        erased: true,
        epoch: null,
        senderGeneration: null,
        ct: null,
        commitment: null,
        signature: null,
      }),
    );
    mocks.epochKey.mockResolvedValue(null);
    await expect(draft.send()).resolves.toMatchObject({ id: MESSAGE, erased: true, content: null, evidence: null });
    expect(mocks.rpc.mock.calls[1]).toEqual(mocks.rpc.mock.calls[0]);
    expect(mocks.epochKey).not.toHaveBeenCalled();
  });

  it("bootstraps the active account and verified epoch without a cached group or viewer", async () => {
    useAppStore.getState().reset();
    useKeyStore.getState().reset();
    const draft = prepare();
    mocks.unlockAccountKeys.mockImplementationOnce(() => useKeyStore.setState({ userId: SENDER, account }));
    mocks.currentEpochKey.mockRejectedValueOnce(new RequestError("group_locked"));
    expect(mocks.rpc).not.toHaveBeenCalled();
    await expect(draft.send()).resolves.toMatchObject({ senderId: SENDER, groupId: GROUP, content: TEXT });
    expect(mocks.unlockAccountKeys).toHaveBeenCalledExactlyOnceWith(SENDER);
    expect(mocks.requestGroupKeys).toHaveBeenCalledTimes(1);
  });

  it("does not sign for a session different from the prepared sender", async () => {
    const draft = prepare();
    mocks.sessionUserId.mockResolvedValueOnce(OTHER);
    await expect(draft.send()).rejects.toMatchObject({ code: "unauthenticated" });
    await expect(draft.send()).rejects.toMatchObject({ code: "unauthenticated" });
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.currentEpochKey).not.toHaveBeenCalled();
  });

  it.each(["auth", "account", "group", "membership"])(
    "fences a held ack and every replay after %s changes",
    async (scope) => {
      const entered = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      mocks.rpc.mockImplementationOnce(async (_name: string, args: SendArgs) => {
        entered.resolve();
        await release.promise;
        return reply(row(args));
      });
      const draft = prepare();
      const sending = draft.send();
      await entered.promise;
      let code: string;
      if (scope === "auth") {
        startNewSession();
        code = "unauthenticated";
      } else if (scope === "account") {
        useKeyStore.setState({ account: { ...account, generation: 2 } });
        useKeyStore.setState({ account });
        code = "stale_account_key";
      } else {
        if (scope === "group") useAppStore.getState().removeGroup(GROUP);
        else useAppStore.setState({ groups: { [GROUP]: { ...GROUP_SNAPSHOT, members: [] } } });
        useAppStore.setState({ groups: { [GROUP]: GROUP_SNAPSHOT } });
        code = "not_a_member";
      }
      release.resolve();
      await expect(sending).rejects.toMatchObject({ code });
      await expect(draft.send()).rejects.toMatchObject({ code });
      expect(mocks.rpc).toHaveBeenCalledTimes(1);
    },
  );

  it("does not replay after a definite server refusal of the signing generation", async () => {
    mocks.rpc.mockReturnValueOnce(refuse("stale_account_key"));
    const draft = prepare();
    await expect(draft.send()).rejects.toMatchObject({ code: "stale_account_key" });
    await expect(draft.send()).rejects.toMatchObject({ code: "stale_account_key" });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });
});
