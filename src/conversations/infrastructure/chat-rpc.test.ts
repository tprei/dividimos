import { beforeEach, describe, expect, it, vi } from "vitest";
import { readSealedConversation } from "./chat-rpc";
import { readSealedBootstrap, readSealedGroupMetadata } from "@/groups/infrastructure/group-rpc";

const { transport } = vi.hoisted(() => ({ transport: vi.fn() }));
vi.mock("@supabase/ssr", () => ({ createBrowserClient: () => ({ rpc: transport }) }));

const GROUP = "00000000-0000-4000-8000-000000000001";
const OTHER = "00000000-0000-4000-8000-000000000002";
const USER = "00000000-0000-4000-8000-000000000003";
const MESSAGE = "00000000-0000-4000-8000-000000000004";
const AT = "2026-09-01T12:00:00.123456Z";
const EMPTY = {
  messages: [],
  messageCursor: null,
  messagesComplete: true,
  events: [],
  eventCursor: null,
  eventsComplete: true,
  readWatermark: null,
};
const HEAD_ARGS = {
  p_group_id: GROUP,
  p_limit: 50,
  p_chat_version: 1,
  p_message_before_created_at: null,
  p_message_before_id: null,
  p_event_before_created_at: null,
  p_event_before_id: null,
};
const tombstone = {
  id: MESSAGE,
  clientId: "00000000-0000-4000-8000-000000000005",
  groupId: GROUP,
  senderId: USER,
  sender: null,
  createdAt: AT,
  erased: true,
  epoch: null,
  senderGeneration: null,
  ct: null,
  commitment: null,
  signature: null,
};
const event = {
  id: 8,
  groupId: GROUP,
  kind: "expense_edited",
  actorId: null,
  actor: null,
  payload: {},
  expenseId: null,
  settlementId: null,
  subjectUserId: null,
  createdAt: AT,
  ledgerPosition: null,
};

function respond(data: unknown) {
  transport.mockReturnValueOnce(queryResolving({ data, error: null, status: 200 }));
}

function queryResolving(response: unknown) {
  const settled = Promise.resolve(response);
  return Object.assign(settled, { abortSignal: () => settled });
}

describe("sealed chat reads", () => {
  beforeEach(() => {
    transport.mockReset();
  });

  it("selects the exact versioned overload and preserves independent cursor args", async () => {
    respond(EMPTY);
    await expect(readSealedConversation(GROUP)).resolves.toEqual(EMPTY);
    expect(transport).toHaveBeenNthCalledWith(1, "get_ledger_conversation", HEAD_ARGS);
    respond(EMPTY);
    await readSealedConversation(GROUP, { messageBefore: null, eventBefore: { createdAt: AT, id: "8" } });
    expect(transport).toHaveBeenNthCalledWith(2, "get_ledger_conversation", {
      ...HEAD_ARGS,
      p_event_before_created_at: AT,
      p_event_before_id: 8,
    });
    respond(EMPTY);
    await readSealedConversation(GROUP, { messageBefore: { createdAt: AT, id: MESSAGE }, eventBefore: null });
    expect(transport).toHaveBeenNthCalledWith(3, "get_ledger_conversation", {
      ...HEAD_ARGS,
      p_message_before_created_at: AT,
      p_message_before_id: MESSAGE,
    });
  });

  it.each([
    ["messages", tombstone],
    ["events", event],
  ] as const)("rejects a foreign group in %s", async (stream, row) => {
    respond({ ...EMPTY, [stream]: [row, { ...row, groupId: OTHER }] });
    await expect(readSealedConversation(GROUP)).rejects.toMatchObject({
      code: "invalid_wire",
      cause: { path: [stream, 1, "groupId"] },
    });
  });

  it("does not accept an invalid event cursor on either side of the RPC", async () => {
    await expect(
      readSealedConversation(GROUP, {
        messageBefore: null,
        eventBefore: { createdAt: AT, id: "1e3" },
      }),
    ).rejects.toMatchObject({ code: "invalid_argument" });
    expect(transport).not.toHaveBeenCalled();
    respond({ ...EMPTY, eventCursor: { id: "8", createdAt: AT }, eventsComplete: false });
    await expect(readSealedConversation(GROUP)).rejects.toMatchObject({
      code: "invalid_wire",
      cause: { path: ["eventCursor", "id"] },
    });
  });

  it("reads sealed previews through the named metadata and bootstrap overloads", async () => {
    const metadata = {
      group: {
        id: GROUP,
        kind: "group",
        creatorId: USER,
        dmUserA: null,
        dmUserB: null,
        ledgerVersion: 0,
        createdAt: AT,
      },
      profile: { epoch: 1, revision: 1, ct: "\\x0102" },
      dmCounterparty: null,
      dmState: "normal",
      members: [],
      lastEventId: 0,
      unreadCount: 0,
      lastMessage: tombstone,
      lastActivityAt: AT,
      archivedAt: null,
      financialHistorySharedAt: null,
      formerMembers: [],
    };
    respond(metadata);
    await expect(readSealedGroupMetadata(GROUP)).resolves.toEqual(metadata);
    expect(transport).toHaveBeenNthCalledWith(1, "get_group_ledger_metadata", { p_group_id: GROUP, p_chat_version: 1 });
    const me = {
      id: USER,
      handle: "ana",
      name: "Ana",
      avatarUrl: null,
      isBot: false,
      email: "ana@example.test",
      onboarded: true,
      notificationPreferences: { expenses: true },
    };
    const bootstrap = { me, groups: [metadata], serverTime: AT };
    respond(bootstrap);
    await expect(readSealedBootstrap()).resolves.toEqual(bootstrap);
    expect(transport).toHaveBeenNthCalledWith(2, "bootstrap_ledger", { p_chat_version: 1 });
  });
});
