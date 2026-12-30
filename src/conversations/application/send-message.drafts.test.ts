import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { generateIdentityKeyPair, importSigningKey } from "@/keys/infrastructure/signing";
import type { UnlockedAccount } from "@/keys/infrastructure/key-storage";
import type { OpenedChatMessage, SealedChatLive } from "@/groups/infrastructure/message-wire";
import { useAppStore } from "@/store/app-store";
import { useKeyStore } from "@/keys/application/keys-store";
import type { ChatMessage } from "@/groups/domain/message";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { Me, Person } from "@/people/domain/person";
import { RequestError } from "@/shared/kernel/request-error";
import { abandonChatDraft, isChatDraftRevoked, sendMessage } from "./send-message";
import { loadConversation } from "@/conversations/application/load-conversation";
import { startNewSession } from "@/shared/backend/session";

// The real sealed sender runs: only the transport and the key lookups are
// mocked, so every assertion exercises the exact envelope that ships.
const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  sessionUserId: vi.fn(),
  currentEpochKey: vi.fn(),
  epochKey: vi.fn(),
  unlockAccountKeys: vi.fn(),
  requestGroupKeys: vi.fn(),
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
    return write();
  },
}));
vi.mock("@/groups/application/load-group", () => ({
  loadGroup: vi.fn(async () => {}),
}));
vi.mock("@/conversations/application/load-conversation", () => ({
  loadConversation: vi.fn(async () => {}),
}));

const ME_ID = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const GROUP = "33333333-3333-4333-8333-333333333333";
const NEW_GROUP = "44444444-4444-4444-8444-444444444444";
const DRAFT = "55555555-5555-4555-8555-555555555555";
const NEW_DRAFT = "66666666-6666-4666-8666-666666666666";
const MESSAGE = "77777777-7777-4777-8777-777777777777";
const OLD_ID = "88888888-8888-4888-8888-888888888888";
const OLD_CLIENT = "99999999-9999-4999-8999-999999999999";
const DATE = "2026-01-02T00:00:00.000000Z";
const SENT_AT = "2026-01-02T00:00:05.000000Z";
const TEXT = "Olá! 🥁";

const ME: Me = {
  id: ME_ID,
  name: "Alice",
  handle: "alice",
  avatarUrl: null,
  isBot: false,
  email: "alice@example.com",
  onboarded: true,
  notificationPreferences: {},
};
const OTHER_PROFILE: Person = {
  id: OTHER,
  name: "Bia",
  handle: "bia",
  avatarUrl: null,
  isBot: false,
};
const OLD_MESSAGE: ChatMessage = {
  id: OLD_ID,
  clientId: OLD_CLIENT,
  groupId: GROUP,
  senderId: OTHER,
  content: "Oi",
  erased: false,
  createdAt: DATE,
  sender: OTHER_PROFILE,
};

type SendArgs = Record<"p_client_id" | "p_group_id" | "p_ct" | "p_commitment" | "p_signature", string> &
  Record<"p_epoch" | "p_sender_generation", number>;

function row(args: SendArgs): SealedChatLive {
  return {
    id: MESSAGE,
    groupId: args.p_group_id,
    clientId: args.p_client_id,
    senderId: ME_ID,
    sender: null,
    createdAt: SENT_AT,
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
type Reply = { data: unknown; error: { message: string } | null; status: number };

function groupSnapshot(groupId: string, status: "accepted" | "invited" = "accepted"): GroupSnapshot {
  return {
    group: {
      id: groupId,
      kind: "group",
      name: "Viagem",
      creatorId: ME_ID,
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 1,
      createdAt: DATE,
    },
    dmCounterparty: null,
    dmState: "normal",
    members: [
      { groupId, userId: ME_ID, status, invitedBy: null, acceptedAt: status === "accepted" ? DATE : null, user: ME },
      { groupId, userId: OTHER, status: "accepted", invitedBy: ME_ID, acceptedAt: DATE, user: OTHER_PROFILE },
    ],
    balances: [],
    guests: [],
    settlements: [],
    recentExpenses: [],
    expenseCount: 0,
    lastEventId: 0,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: DATE,
    pairwiseEdges: [],
    archivedAt: null,
    financialHistorySharedAt: null,
    formerGuests: [],
    formerMembers: [],
  };
}

function seedConversation(): void {
  useAppStore.setState({
    conversations: {
      [GROUP]: {
        messages: [OLD_MESSAGE],
        events: [],
        messageCursor: null,
        messagesComplete: true,
        eventCursor: null,
        eventsComplete: true,
        readWatermark: null,
        reconcile: { status: "ready", readableThroughMessageId: OLD_ID },
      },
    },
  });
}

const messages = () => useAppStore.getState().conversations[GROUP]?.messages ?? [];
const boundary = () => useAppStore.getState().conversations[GROUP]?.reconcile.readableThroughMessageId ?? null;

/** Sends waiting on their gate; a failing test must still settle its send, or its draft stays pending in the module-level map. */
const openSends: Array<() => void> = [];

/** Holds one in-flight sealed send and hands back its committed envelope. */
function heldSend(): { entered: Promise<void>; release(args: SendArgs): void; sent(): SendArgs } {
  const entered = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<Reply>();
  let sentArgs: SendArgs | null = null;
  const release = (args: SendArgs) => gate.resolve(reply(row(args)));
  mocks.rpc.mockImplementationOnce((_name: string, args: SendArgs) => {
    sentArgs = args;
    entered.resolve();
    return gate.promise;
  });
  openSends.push(() => {
    if (sentArgs !== null) release(sentArgs);
  });
  return {
    entered: entered.promise,
    sent: () => {
      if (sentArgs === null) throw new Error("the send has not reached the transport");
      return sentArgs;
    },
    release,
  };
}

afterEach(() => {
  for (const settle of openSends.splice(0)) settle();
});

let account: UnlockedAccount;
let firstKey: CryptoKey;

beforeEach(async () => {
  vi.clearAllMocks();
  // Revoked drafts stay registered until their composer retires them.
  abandonChatDraft(GROUP, DRAFT);
  abandonChatDraft(GROUP, NEW_DRAFT);
  abandonChatDraft(NEW_GROUP, DRAFT);
  startNewSession();
  useAppStore.getState().reset();
  useKeyStore.getState().reset();
  const [identity, first] = await Promise.all([generateIdentityKeyPair(), importAeadKey(new Uint8Array(32).fill(1))]);
  firstKey = first;
  account = {
    userId: ME_ID,
    generation: 1,
    identityPublicRaw: identity.publicRaw,
    signingKey: await importSigningKey(identity.privatePkcs8),
    decryptionKey: first,
    encryptionPublicRaw: new Uint8Array(32),
    selfDataKey: first,
    vendorDataKey: first,
    receiptDigestKey: new Uint8Array(32),
  };
  useAppStore.setState({ me: ME });
  useKeyStore.setState({ userId: ME_ID, account });
  seedConversation();
  mocks.rpc.mockReset().mockImplementation((_name: string, args: SendArgs) => reply(row(args)));
  mocks.sessionUserId.mockReset().mockResolvedValue(ME_ID);
  mocks.currentEpochKey.mockReset().mockResolvedValue({ epoch: 1, key: firstKey });
  mocks.epochKey.mockReset().mockResolvedValue(firstKey);
  mocks.unlockAccountKeys.mockReset().mockResolvedValue(undefined);
  mocks.requestGroupKeys.mockReset().mockResolvedValue(undefined);
});

describe("sendMessage", () => {
  it("refuses an absent viewer and a known pending invite, but keeps a cold group sendable", async () => {
    useAppStore.setState({ me: null });
    await expect(sendMessage(GROUP, TEXT, DRAFT)).rejects.toMatchObject({ code: "unauthenticated" });
    useAppStore.setState({ me: ME, groups: { [GROUP]: groupSnapshot(GROUP, "invited") } });
    await expect(sendMessage(GROUP, TEXT, DRAFT)).rejects.toMatchObject({ code: "not_a_member" });
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(messages()).toEqual([OLD_MESSAGE]);

    // A freshly opened or accepted DM whose group has not reached the store
    // yet stays sendable: the server is definitive.
    useAppStore.setState({ groups: {} });
    const held = heldSend();
    const pending = sendMessage(GROUP, TEXT, DRAFT);
    await held.entered;
    expect(messages()).toEqual([OLD_MESSAGE, expect.objectContaining({ id: DRAFT, clientId: DRAFT, content: TEXT })]);
    // The accepted DM lands mid-flight; the draft adopts it and still publishes.
    useAppStore.setState({ groups: { [GROUP]: groupSnapshot(GROUP) } });
    held.release(held.sent());
    await expect(pending).resolves.toMatchObject({ id: MESSAGE, content: TEXT });
    expect(messages()).toEqual([OLD_MESSAGE, expect.objectContaining({ id: MESSAGE, clientId: DRAFT })]);
    expect(boundary()).toBe(OLD_ID);
  });

  it("publishes exactly one sealed send and replaces the optimistic row with the verified acknowledgement", async () => {
    useAppStore.setState({ groups: { [GROUP]: groupSnapshot(GROUP) } });
    const ack = await sendMessage(GROUP, TEXT, DRAFT);
    expect(ack).toMatchObject({
      id: MESSAGE,
      clientId: DRAFT,
      groupId: GROUP,
      senderId: ME_ID,
      content: TEXT,
      erased: false,
    });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    const [name, args] = mocks.rpc.mock.calls[0]!;
    expect(name).toBe("send_message");
    expect(args).toMatchObject({ p_client_id: DRAFT, p_group_id: GROUP, p_epoch: 1, p_sender_generation: 1 });
    expect(args).not.toHaveProperty("p_content");
    const conversation = useAppStore.getState().conversations[GROUP]!;
    expect(conversation.messages.map((row) => row.id)).toEqual([OLD_ID, MESSAGE]);
    const opened = conversation.messages[1] as OpenedChatMessage;
    expect(opened.evidence?.scope.clientId).toBe(DRAFT);
    expect(boundary()).toBe(OLD_ID);
  });

  it("retries an unknown outcome with the same client id and the same envelope", async () => {
    useAppStore.setState({ groups: { [GROUP]: groupSnapshot(GROUP) } });
    mocks.rpc.mockImplementationOnce(() => refuse("failed to fetch", 0));
    await expect(sendMessage(GROUP, TEXT, DRAFT)).rejects.toMatchObject({ code: "network" });
    expect(messages()).toEqual([OLD_MESSAGE]);
    await vi.waitFor(() => expect(loadConversation).toHaveBeenCalledExactlyOnceWith(GROUP));
    expect(boundary()).toBe(OLD_ID);

    await expect(sendMessage(GROUP, TEXT, DRAFT)).resolves.toMatchObject({ id: MESSAGE, content: TEXT });
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    expect(mocks.rpc.mock.calls[1]![1]).toEqual(mocks.rpc.mock.calls[0]![1]);
    expect(mocks.currentEpochKey).toHaveBeenCalledTimes(1);
    expect(mocks.epochKey).toHaveBeenCalledExactlyOnceWith(GROUP, 1);
    expect(messages()).toEqual([OLD_MESSAGE, expect.objectContaining({ id: MESSAGE, clientId: DRAFT })]);
    expect(boundary()).toBe(OLD_ID);
  });

  it("joins duplicate submits into one flight with one optimistic row", async () => {
    useAppStore.setState({ groups: { [GROUP]: groupSnapshot(GROUP) } });
    const held = heldSend();
    const first = sendMessage(GROUP, TEXT, DRAFT);
    const second = sendMessage(GROUP, TEXT, DRAFT);
    await held.entered;
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(messages()).toEqual([OLD_MESSAGE, expect.objectContaining({ id: DRAFT, clientId: DRAFT, content: TEXT })]);
    held.release(held.sent());
    const [firstAck, secondAck] = await Promise.all([first, second]);
    expect(firstAck).toEqual(secondAck);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(messages()).toEqual([OLD_MESSAGE, expect.objectContaining({ id: MESSAGE })]);
  });

  it("surfaces a durable lock, keeps the read boundary and unlocks into the same draft id", async () => {
    useAppStore.setState({ groups: { [GROUP]: groupSnapshot(GROUP) } });
    mocks.currentEpochKey.mockRejectedValue(new RequestError("group_locked"));
    await expect(sendMessage(GROUP, TEXT, DRAFT)).rejects.toMatchObject({ code: "group_locked" });
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(messages()).toEqual([OLD_MESSAGE]);
    await vi.waitFor(() => expect(loadConversation).toHaveBeenCalledExactlyOnceWith(GROUP));
    expect(boundary()).toBe(OLD_ID);

    mocks.currentEpochKey.mockResolvedValue({ epoch: 1, key: firstKey });
    await expect(sendMessage(GROUP, TEXT, DRAFT)).resolves.toMatchObject({ id: MESSAGE, content: TEXT });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(messages()).toEqual([OLD_MESSAGE, expect.objectContaining({ id: MESSAGE, clientId: DRAFT })]);
    expect(boundary()).toBe(OLD_ID);
  });

  it("retires a draft abandoned mid-flight, still publishes its result, and sends edits under a new id", async () => {
    useAppStore.setState({ groups: { [GROUP]: groupSnapshot(GROUP) } });
    const held = heldSend();
    const pending = sendMessage(GROUP, TEXT, DRAFT);
    await held.entered;
    abandonChatDraft(GROUP, DRAFT);
    expect(messages()).toEqual([OLD_MESSAGE]);
    await expect(sendMessage(GROUP, TEXT, DRAFT)).rejects.toMatchObject({ code: "invalid_argument" });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    held.release(held.sent());
    await expect(pending).resolves.toMatchObject({ id: MESSAGE, content: TEXT });
    expect(messages()).toEqual([OLD_MESSAGE, expect.objectContaining({ id: MESSAGE, clientId: DRAFT })]);
    await expect(sendMessage(GROUP, "Editada", NEW_DRAFT)).resolves.toMatchObject({
      clientId: NEW_DRAFT,
      content: "Editada",
    });
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    expect(mocks.rpc.mock.calls[1]![1]).toMatchObject({ p_client_id: NEW_DRAFT, p_group_id: GROUP });
    expect(boundary()).toBe(OLD_ID);
  });

  it("cannot re-seal a draft id abandoned after a settled failure", async () => {
    useAppStore.setState({ groups: { [GROUP]: groupSnapshot(GROUP) } });
    mocks.rpc.mockImplementationOnce(() => refuse("failed to fetch", 0));
    await expect(sendMessage(GROUP, TEXT, DRAFT)).rejects.toMatchObject({ code: "network" });
    abandonChatDraft(GROUP, DRAFT);
    // The composer mints a new id after an edit; a spent id re-seals a fresh
    // envelope and the server is definitive about the mismatch.
    mocks.rpc.mockImplementationOnce(() => refuse("invalid_argument"));
    await expect(sendMessage(GROUP, TEXT, DRAFT)).rejects.toMatchObject({ code: "invalid_argument" });
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    expect(mocks.rpc.mock.calls[1]![1]).toMatchObject({ p_client_id: DRAFT });
    expect(mocks.rpc.mock.calls[1]![1].p_ct).not.toBe(mocks.rpc.mock.calls[0]![1].p_ct);
  });

  it("fences a held acknowledgement after auth loss, without publishing or reconciling", async () => {
    useAppStore.setState({ groups: { [GROUP]: groupSnapshot(GROUP) } });
    const held = heldSend();
    const pending = sendMessage(GROUP, TEXT, DRAFT);
    await held.entered;
    startNewSession();
    held.release(held.sent());
    await expect(pending).rejects.toMatchObject({ code: "unauthenticated" });
    expect(messages()).toEqual([OLD_MESSAGE]);
    expect(loadConversation).not.toHaveBeenCalled();
    // The server may already hold this id's envelope, so a revoked id is refused.
    await expect(sendMessage(GROUP, TEXT, DRAFT)).rejects.toMatchObject({ code: "unauthenticated" });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  it("fences a held acknowledgement after the account key changes", async () => {
    useAppStore.setState({ groups: { [GROUP]: groupSnapshot(GROUP) } });
    const held = heldSend();
    const pending = sendMessage(GROUP, TEXT, DRAFT);
    await held.entered;
    useKeyStore.setState({ account: { ...account, generation: 2 } });
    held.release(held.sent());
    await expect(pending).rejects.toMatchObject({ code: "stale_account_key" });
    expect(messages()).toEqual([OLD_MESSAGE]);
    expect(loadConversation).not.toHaveBeenCalled();
    useKeyStore.setState({ account });
    await expect(sendMessage(GROUP, TEXT, DRAFT)).rejects.toMatchObject({ code: "stale_account_key" });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  it("refuses a revoked client id instead of resealing it under the current key", async () => {
    useAppStore.setState({ groups: { [GROUP]: groupSnapshot(GROUP) } });
    const held = heldSend();
    const pending = sendMessage(GROUP, TEXT, DRAFT);
    await held.entered;
    useKeyStore.setState({ account: { ...account, generation: 2 } });
    expect(isChatDraftRevoked(GROUP, DRAFT)).toBe(true);
    held.release(held.sent());
    await expect(pending).rejects.toMatchObject({ code: "stale_account_key" });
    expect(messages()).toEqual([OLD_MESSAGE]);
    await expect(sendMessage(GROUP, TEXT, DRAFT)).rejects.toMatchObject({ code: "stale_account_key" });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    abandonChatDraft(GROUP, DRAFT);
    expect(isChatDraftRevoked(GROUP, DRAFT)).toBe(false);
    await expect(sendMessage(GROUP, TEXT, NEW_DRAFT)).resolves.toMatchObject({ id: MESSAGE, content: TEXT });
    expect(messages()).toEqual([OLD_MESSAGE, expect.objectContaining({ id: MESSAGE, clientId: NEW_DRAFT })]);
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    expect(mocks.rpc.mock.calls[1]![1]).toMatchObject({ p_client_id: NEW_DRAFT, p_sender_generation: 2 });
  });

  it("publishes a scoped tombstone acknowledgement without an old epoch key", async () => {
    useAppStore.setState({ groups: { [GROUP]: groupSnapshot(GROUP) } });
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
    const tombstone = await sendMessage(GROUP, TEXT, DRAFT);
    expect(tombstone).toMatchObject({ id: MESSAGE, clientId: DRAFT, erased: true, content: null });
    expect(mocks.epochKey).not.toHaveBeenCalled();
    const conversation = useAppStore.getState().conversations[GROUP]!;
    expect(conversation.messages.map((row) => row.id)).toEqual([OLD_ID, MESSAGE]);
    expect(conversation.messages[1]).toMatchObject({ erased: true, content: null });
    expect(boundary()).toBe(OLD_ID);
  });

  it("does not borrow a prepared handle across groups", async () => {
    useAppStore.setState({
      groups: { [GROUP]: groupSnapshot(GROUP), [NEW_GROUP]: groupSnapshot(NEW_GROUP) },
    });
    mocks.rpc.mockImplementationOnce(() => refuse("failed to fetch", 0));
    await expect(sendMessage(GROUP, TEXT, DRAFT)).rejects.toMatchObject({ code: "network" });
    await expect(sendMessage(NEW_GROUP, TEXT, DRAFT)).resolves.toMatchObject({ clientId: DRAFT, groupId: NEW_GROUP });
    expect(mocks.rpc.mock.calls[0]![1]).toMatchObject({ p_group_id: GROUP });
    expect(mocks.rpc.mock.calls[1]![1]).toMatchObject({ p_group_id: NEW_GROUP, p_client_id: DRAFT });
  });
});
