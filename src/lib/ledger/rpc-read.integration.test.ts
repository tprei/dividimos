import { describe, it, expect, beforeAll } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  createTestUsers,
  authenticateAs,
  createGroupWithMembers,
  createExpense,
  equalSplitPayload,
  expectRpcError,
  withPg,
  resetRateLimit,
  type TestUser,
} from "@/test/integration-helpers";

// Minimal wire types (contract: local://p1-contract.md "Wire shapes").
interface UserProfile {
  id: string;
  handle: string;
  name: string;
  avatarUrl: string | null;
  isBot: boolean;
}

interface MeProfile extends UserProfile {
  email: string;
  pixKeyType: string | null;
  pixKeyHint: string | null;
  onboarded: boolean;
  notificationPreferences: Record<string, unknown> | null;
}

interface GroupInfo {
  id: string;
  kind: string;
  name: string;
  creatorId: string;
  dmUserA: string | null;
  dmUserB: string | null;
  ledgerVersion: number;
  createdAt: string;
}

interface GroupSnapshot {
  group: GroupInfo;
  dmCounterparty: UserProfile | null;
  members: Array<{
    groupId: string;
    userId: string;
    status: string;
    invitedBy: string | null;
    acceptedAt: string | null;
    user: UserProfile;
  }>;
  balances: Array<{ kind: string; participantId: string; netCents: number }>;
  guests: Array<{ id: string; displayName: string; expenseId: string }>;
  settlements: unknown[];
  recentExpenses: ExpenseSummary[];
  lastEventId: number;
  unreadCount: number;
  lastMessage: {
    content: string | null;
    erased: boolean;
    senderId: string;
    createdAt: string;
    sender: UserProfile;
  } | null;
  lastActivityAt: string | null;
  expenseCount: number;
  pairwiseEdges: Array<{
    fromKind: string;
    fromId: string;
    toId: string;
    amountCents: number;
  }>;
}

interface ExpenseSummary {
  id: string;
  groupId: string;
  creatorId: string;
  status: string;
  occurredOn: string;
  createdAt: string;
  versionNo: number;
  title: string;
  merchantName: string | null;
  expenseType: string;
  totalCents: number;
  myShareCents: number;
  myPaidCents: number;
  participantCount: number;
}

interface ExpenseVersion {
  expenseId: string;
  versionNo: number;
  authorId: string;
  createdAt: string;
  occurredOn: string;
  title: string;
  merchantName: string | null;
  expenseType: string;
  totalCents: number;
  serviceFeeBasisPoints: number;
  fixedFeeCents: number;
  payload: unknown;
  changeSummary: unknown;
}

interface ExpenseDetail {
  expense: {
    id: string;
    groupId: string;
    creatorId: string;
    status: string;
    currentVersionNo: number;
    occurredOn: string;
    createdAt: string;
    deletedAt: string | null;
    deletedBy: string | null;
  };
  current: ExpenseVersion;
  versions: ExpenseVersion[];
  participants: Array<{
    participantIndex: number;
    kind: string;
    shareCents: number;
    paidCents: number;
    user: UserProfile | null;
    guest: unknown;
  }>;
  group: { id: string; name: string; kind: string };
}

interface ChatMessage {
  id: string;
  clientId: string;
  groupId: string;
  senderId: string;
  content: string | null;
  erased: boolean;
  createdAt: string;
  sender: UserProfile;
}

interface GroupEvent {
  id: number;
  groupId: string;
  actorId: string | null;
  kind: string;
  expenseId: string | null;
  settlementId: string | null;
  subjectUserId: string | null;
  payload: unknown;
  createdAt: string;
  actor: UserProfile | null;
  expenseTitle: string | null;
}

interface ExpensePageWire {
  expenses: ExpenseSummary[];
  nextCursor: { createdAt: string; id: string } | null;
  complete: boolean;
  total: number;
}

interface PageCursorWire {
  createdAt: string;
  id: string | number;
}

interface Conversation {
  messages: ChatMessage[];
  messageCursor: PageCursorWire | null;
  messagesComplete: boolean;
  events: GroupEvent[];
  eventCursor: PageCursorWire | null;
  eventsComplete: boolean;
  readWatermark: { lastReadAt: string; lastReadMessageId: string } | null;
}

interface BootstrapPayload {
  me: MeProfile;
  groups: GroupSnapshot[];
  serverTime: string;
}

type RpcResult<T> = {
  data: T | null;
  error: { message: string; code?: string } | null;
};

async function rpc<T>(
  client: SupabaseClient,
  fn: string,
  args: Record<string, unknown>,
): Promise<RpcResult<T>> {
  return (await client.rpc(fn, args)) as RpcResult<T>;
}

async function rpcOk<T>(
  client: SupabaseClient,
  fn: string,
  args: Record<string, unknown>,
): Promise<T> {
  const { data, error } = await rpc<T>(client, fn, args);
  if (error) throw new Error(`${fn} failed: ${error.message}`);
  if (data === null || data === undefined) {
    throw new Error(`${fn} returned no data`);
  }
  return data;
}

const ME_KEYS = [
  "id",
  "handle",
  "name",
  "avatarUrl",
  "isBot",
  "email",
  "pixKeyType",
  "pixKeyHint",
  "onboarded",
  "notificationPreferences",
];

const SNAPSHOT_KEYS = [
  "group",
  "dmCounterparty",
  "members",
  "balances",
  "guests",
  "settlements",
  "recentExpenses",
  "lastEventId",
  "unreadCount",
  "lastMessage",
  "lastActivityAt",
  "expenseCount",
  "pairwiseEdges",
];

const EXPENSE_SUMMARY_KEYS = [
  "id",
  "groupId",
  "creatorId",
  "status",
  "occurredOn",
  "createdAt",
  "versionNo",
  "title",
  "merchantName",
  "expenseType",
  "totalCents",
  "myShareCents",
  "myPaidCents",
  "participantCount",
];

const EXPENSE_DETAIL_KEYS = ["expense", "current", "versions", "participants", "group"];

const CHAT_MESSAGE_KEYS = [
  "id",
  "clientId",
  "groupId",
  "senderId",
  "content",
  "erased",
  "createdAt",
  "sender",
];

const PUBLIC_TABLES = [
  "users",
  "groups",
  "group_members",
  "group_invite_links",
  "expenses",
  "expense_versions",
  "guests",
  "settlements",
  "group_balances",
  "group_events",
  "chat_messages",
  "conversation_reads",
  "push_subscriptions",
  "rate_limit_counters",
  "vendor_charges",
] as const;

describe.skipIf(!isIntegrationTestReady)("ledger read RPCs — integration", () => {
  let userA!: TestUser;
  let userB!: TestUser;
  let userX!: TestUser;
  let g1!: string;
  let g2!: string;
  let expenseId!: string;
  let msgA!: ChatMessage;
  let msgB!: ChatMessage;

  const EXPENSE_TITLE = "Jantar de sexta";
  const EXPENSE_DATE = "2026-09-01";
  const MSG_A = "primeira mensagem do A";
  const MSG_B = "primeira mensagem do B";

  beforeAll(async () => {
    [userA, userB, userX] = await createTestUsers(3);

    g1 = await createGroupWithMembers(userA, [userB], "Leitura G1");
    const created = await createExpense(userA, {
      groupId: g1,
      title: EXPENSE_TITLE,
      occurredOn: EXPENSE_DATE,
      totalCents: 1000,
      payload: equalSplitPayload([userA.id, userB.id], 1000),
    });
    expenseId = created.expenseId;

    msgA = await rpcOk<ChatMessage>(authenticateAs(userA), "send_message", {
      p_client_id: crypto.randomUUID(),
      p_group_id: g1,
      p_content: MSG_A,
    });
    msgB = await rpcOk<ChatMessage>(authenticateAs(userB), "send_message", {
      p_client_id: crypto.randomUUID(),
      p_group_id: g1,
      p_content: MSG_B,
    });

    // G2 ends up A-only, but carries one event (member_invited from creation)
    // so get_activity can be checked across both of A's groups.
    const g2Ack = await rpcOk<{ groupId: string }>(
      authenticateAs(userA),
      "create_group",
      { p_name: "Leitura G2", p_member_ids: [userB.id] },
    );
    g2 = g2Ack.groupId;
    await rpcOk<unknown>(authenticateAs(userB), "decline_invitation", {
      p_group_id: g2,
    });
  });

  it("bootstraps A with exactly G1 and G2 and the exact Me shape", async () => {
    const boot = await rpcOk<BootstrapPayload>(authenticateAs(userA), "bootstrap", {});
    expect(Object.keys(boot.me).sort()).toEqual([...ME_KEYS].sort());
    expect("pixKeyEncrypted" in boot.me).toBe(false);
    expect(boot.me.id).toBe(userA.id);
    expect(boot.groups.map((g) => g.group.id).sort()).toEqual([g1, g2].sort());
    expect(typeof boot.serverTime).toBe("string");
  });

  it("bootstraps B with only G1", async () => {
    const boot = await rpcOk<BootstrapPayload>(authenticateAs(userB), "bootstrap", {});
    expect(boot.groups.map((g) => g.group.id)).toEqual([g1]);
  });

  it("bootstraps an outsider with no groups", async () => {
    const boot = await rpcOk<BootstrapPayload>(authenticateAs(userX), "bootstrap", {});
    expect(boot.me.id).toBe(userX.id);
    expect(boot.groups).toEqual([]);
  });

  it("get_group exposes exactly the snapshot keys with members and balances", async () => {
    const snap = await rpcOk<GroupSnapshot>(authenticateAs(userA), "get_group", {
      p_group_id: g1,
    });
    expect(Object.keys(snap).sort()).toEqual([...SNAPSHOT_KEYS].sort());
    expect(snap.group.id).toBe(g1);
    expect(snap.members.map((m) => m.userId).sort()).toEqual(
      [userA.id, userB.id].sort(),
    );
    // A paid the whole 1000 and owes half; B owes half.
    const balanceA = snap.balances.find(
      (b) => b.kind === "user" && b.participantId === userA.id,
    );
    const balanceB = snap.balances.find(
      (b) => b.kind === "user" && b.participantId === userB.id,
    );
    expect(balanceA?.netCents).toBe(500);
    expect(balanceB?.netCents).toBe(-500);
  });

  it("recentExpenses carries exact ExpenseSummary keys and per-viewer shares", async () => {
    const snapA = await rpcOk<GroupSnapshot>(authenticateAs(userA), "get_group", {
      p_group_id: g1,
    });
    expect(snapA.recentExpenses).toHaveLength(1);
    const forA = snapA.recentExpenses[0];
    if (!forA) throw new Error("expected one recent expense for A");
    expect(Object.keys(forA).sort()).toEqual([...EXPENSE_SUMMARY_KEYS].sort());
    expect(forA.id).toBe(expenseId);
    expect(forA.totalCents).toBe(1000);
    expect(forA.occurredOn).toBe(EXPENSE_DATE);
    expect(forA.participantCount).toBe(2);
    expect(forA.myShareCents).toBe(500);
    expect(forA.myPaidCents).toBe(1000);

    const snapB = await rpcOk<GroupSnapshot>(authenticateAs(userB), "get_group", {
      p_group_id: g1,
    });
    const forB = snapB.recentExpenses[0];
    if (!forB) throw new Error("expected one recent expense for B");
    expect(forB.myShareCents).toBe(500);
    expect(forB.myPaidCents).toBe(0);
  });

  it("reports the active expense count instead of the recent preview length", async () => {
    const [countUser, countMember] = await createTestUsers(2);
    const countGroup = await createGroupWithMembers(
      countUser,
      [countMember],
      "Leitura de contagem",
    );
    await createExpense(countUser, {
      groupId: countGroup,
      title: "Despesa ativa",
      totalCents: 1000,
      payload: equalSplitPayload([countUser.id, countMember.id], 1000),
    });
    const deleted = await createExpense(countUser, {
      groupId: countGroup,
      title: "Despesa removida",
      totalCents: 2000,
      payload: equalSplitPayload([countUser.id, countMember.id], 2000),
    });
    await rpcOk(authenticateAs(countUser), "delete_expense", {
      p_expense_id: deleted.expenseId,
    });

    const snap = await rpcOk<GroupSnapshot>(authenticateAs(countUser), "get_group", {
      p_group_id: countGroup,
    });
    expect(snap.expenseCount).toBe(1);
  });

  it("counts unread per sender, and mark_read clears only the caller's count", async () => {
    const bootA1 = await rpcOk<BootstrapPayload>(authenticateAs(userA), "bootstrap", {});
    const before = bootA1.groups.find((g) => g.group.id === g1);
    if (!before) throw new Error("G1 missing from A's bootstrap");
    expect(before.unreadCount).toBe(1);
    expect(before.lastMessage).toEqual({
      content: MSG_B,
      erased: false,
      senderId: userB.id,
      createdAt: msgB.createdAt,
      sender: expect.objectContaining({ id: userB.id }),
    });

    const { error } = await rpc(authenticateAs(userA), "mark_read", {
      p_group_id: g1,
      p_last_read_message_id: msgB.id,
    });
    expect(error).toBeNull();

    const bootA2 = await rpcOk<BootstrapPayload>(authenticateAs(userA), "bootstrap", {});
    const after = bootA2.groups.find((g) => g.group.id === g1);
    if (!after) throw new Error("G1 missing from A's bootstrap after mark_read");
    expect(after.unreadCount).toBe(0);

    // B never marked read: A's message is still unread for B.
    const bootB = await rpcOk<BootstrapPayload>(authenticateAs(userB), "bootstrap", {});
    const forB = bootB.groups.find((g) => g.group.id === g1);
    if (!forB) throw new Error("G1 missing from B's bootstrap");
    expect(forB.unreadCount).toBe(1);
  });

  it("get_expense rejects an outsider with not_a_member", async () => {
    const code = await expectRpcError(
      authenticateAs(userX).rpc("get_expense", { p_expense_id: expenseId }),
    );
    expect(code).toBe("not_a_member");
  });

  it("get_expense returns ExpenseDetail with exact top-level keys and participants ordered", async () => {
    const detail = await rpcOk<ExpenseDetail>(
      authenticateAs(userB),
      "get_expense",
      { p_expense_id: expenseId },
    );
    expect(Object.keys(detail).sort()).toEqual([...EXPENSE_DETAIL_KEYS].sort());
    expect(detail.participants.map((p) => p.participantIndex)).toEqual([0, 1]);
    expect(detail.participants.map((p) => p.user?.id).sort()).toEqual(
      [userA.id, userB.id].sort(),
    );
    expect(detail.group.id).toBe(g1);
    expect(detail.current.versionNo).toBe(1);
    expect(detail.versions).toHaveLength(1);
  });

  it("get_conversation returns a newest-first envelope with the exact keys", async () => {
    const conv = await rpcOk<Conversation>(
      authenticateAs(userB),
      "get_conversation",
      { p_group_id: g1, p_limit: 50 },
    );
    expect(Object.keys(conv).sort()).toEqual(
      [
        "eventCursor",
        "events",
        "eventsComplete",
        "messageCursor",
        "messages",
        "messagesComplete",
        "readWatermark",
      ].sort(),
    );
    expect(conv.messages).toHaveLength(2);
    expect(Object.keys(conv.messages[0]!).sort()).toEqual([...CHAT_MESSAGE_KEYS].sort());
    expect(conv.messages[0]!.content).toBe(MSG_B);
    expect(conv.messages[1]!.content).toBe(MSG_A);
    expect(conv.messagesComplete).toBe(true);
    expect(conv.messageCursor).toBeNull();

    const expenseCreated = conv.events.find((e) => e.kind === "expense_created");
    if (!expenseCreated) throw new Error("expense_created event missing");
    expect(expenseCreated.expenseTitle).toBe(EXPENSE_TITLE);
  });

  it("get_conversation applies a strict (created_at, id) message boundary", async () => {
    const page = await rpcOk<Conversation>(
      authenticateAs(userB),
      "get_conversation",
      {
        p_group_id: g1,
        p_message_before_created_at: msgA.createdAt,
        p_message_before_id: msgA.id,
        p_limit: 50,
      },
    );
    // msgA is the oldest message, and the boundary is strict.
    expect(page.messages).toHaveLength(0);
    expect(page.messagesComplete).toBe(true);
  });

  it("get_conversation rejects outsiders, half cursors and out-of-range limits", async () => {
    expect(
      await expectRpcError(
        authenticateAs(userX).rpc("get_conversation", { p_group_id: g1, p_limit: 50 }),
      ),
    ).toBe("not_a_member");

    for (const args of [
      { p_group_id: g1, p_message_before_created_at: msgA.createdAt },
      { p_group_id: g1, p_message_before_id: msgA.id },
      { p_group_id: g1, p_event_before_created_at: msgA.createdAt },
      { p_group_id: g1, p_event_before_id: 1 },
    ]) {
      expect(
        await expectRpcError(authenticateAs(userB).rpc("get_conversation", args)),
      ).toBe("invalid_argument");
    }

    for (const limit of [0, 101]) {
      expect(
        await expectRpcError(
          authenticateAs(userB).rpc("get_conversation", { p_group_id: g1, p_limit: limit }),
        ),
      ).toBe("invalid_argument");
    }
  });

  it("get_conversation echoes the caller's own read watermark", async () => {
    const withoutReceipt = await rpcOk<Conversation>(
      authenticateAs(userB),
      "get_conversation",
      { p_group_id: g1, p_limit: 50 },
    );
    expect(withoutReceipt.readWatermark).toBeNull();

    const { error } = await rpc(authenticateAs(userB), "mark_read", {
      p_group_id: g1,
      p_last_read_message_id: msgA.id,
    });
    expect(error).toBeNull();

    const afterReceipt = await rpcOk<Conversation>(
      authenticateAs(userB),
      "get_conversation",
      { p_group_id: g1, p_limit: 50 },
    );
    expect(afterReceipt.readWatermark?.lastReadMessageId).toBe(msgA.id);

    // The watermark is per caller: A's receipt must not leak into B's envelope.
    const forA = await rpcOk<Conversation>(
      authenticateAs(userA),
      "get_conversation",
      { p_group_id: g1, p_limit: 50 },
    );
    expect(forA.readWatermark?.lastReadMessageId).not.toBe(msgA.id);
  });

  it("get_activity merges events from both groups with ids strictly descending", async () => {
    const events = await rpcOk<GroupEvent[]>(
      authenticateAs(userA),
      "get_activity",
      { p_before_id: null, p_limit: 50 },
    );
    expect(events.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < events.length; i++) {
      expect(events[i - 1]!.id).toBeGreaterThan(events[i]!.id);
    }
    const hasG1 = events.some((e) => e.groupId === g1);
    const hasG2 = events.some((e) => e.groupId === g2);
    expect(hasG1).toBe(true);
    expect(hasG2).toBe(true);
  });

  it("get_group_expenses returns a cursored envelope with the group total", async () => {
    const page = await rpcOk<ExpensePageWire>(
      authenticateAs(userA),
      "get_group_expenses",
      { p_group_id: g1, p_limit: 30 },
    );
    expect(Object.keys(page).sort()).toEqual(
      ["complete", "expenses", "nextCursor", "total"].sort(),
    );
    expect(page.expenses).toHaveLength(1);
    expect(page.expenses[0]!.id).toBe(expenseId);
    expect(page.complete).toBe(true);
    expect(page.nextCursor).toBeNull();
    expect(page.total).toBe(1);
  });

  it("get_group_expenses rejects outsiders, half cursors and bad limits", async () => {
    expect(
      await expectRpcError(
        authenticateAs(userX).rpc("get_group_expenses", { p_group_id: g1, p_limit: 30 }),
      ),
    ).toBe("not_a_member");

    expect(
      await expectRpcError(
        authenticateAs(userA).rpc("get_group_expenses", {
          p_group_id: g1,
          p_before_created_at: "2026-09-01T00:00:00Z",
        }),
      ),
    ).toBe("invalid_argument");

    expect(
      await expectRpcError(
        authenticateAs(userA).rpc("get_group_expenses", { p_group_id: g1, p_limit: 0 }),
      ),
    ).toBe("invalid_argument");
  });

  it("get_my_expenses pages across groups with a total beyond the page", async () => {
    const pagingGroup = await createGroupWithMembers(userA, [userB], "Histórico");
    const created: string[] = [];
    for (let i = 0; i < 3; i++) {
      const ack = await createExpense(userA, {
        groupId: pagingGroup,
        title: `Despesa ${i}`,
        totalCents: 1000 + i,
        payload: equalSplitPayload([userA.id, userB.id], 1000 + i),
      });
      created.push(ack.expenseId);
    }

    const first = await rpcOk<ExpensePageWire>(authenticateAs(userA), "get_my_expenses", {
      p_limit: 2,
    });
    expect(first.expenses).toHaveLength(2);
    expect(first.complete).toBe(false);
    expect(first.nextCursor).not.toBeNull();
    // The total spans every visible group, not this page.
    expect(first.total).toBeGreaterThan(2);

    const seen = new Set(first.expenses.map((e) => e.id));
    let cursor = first.nextCursor;
    let complete = first.complete;
    let guard = 0;
    while (!complete) {
      const next: ExpensePageWire = await rpcOk<ExpensePageWire>(
        authenticateAs(userA),
        "get_my_expenses",
        {
          p_limit: 2,
          p_before_created_at: cursor!.createdAt,
          p_before_id: cursor!.id,
        },
      );
      for (const row of next.expenses) {
        expect(seen.has(row.id)).toBe(false);
        seen.add(row.id);
      }
      cursor = next.nextCursor;
      complete = next.complete;
      if (++guard > 20) throw new Error("cursor walk failed to terminate");
    }

    expect(seen.size).toBe(first.total);
    for (const id of created) expect(seen.has(id)).toBe(true);

    // Another member's unrelated group must not appear for this caller.
    const outsider = await rpcOk<ExpensePageWire>(authenticateAs(userX), "get_my_expenses", {
      p_limit: 50,
    });
    expect(outsider.expenses.some((e: ExpenseSummary) => created.includes(e.id))).toBe(false);
  });

  it("send_message is idempotent on client id", async () => {
    const clientId = crypto.randomUUID();
    const first = await rpcOk<ChatMessage>(authenticateAs(userA), "send_message", {
      p_client_id: clientId,
      p_group_id: g1,
      p_content: "mensagem repetida",
    });
    const second = await rpcOk<ChatMessage>(authenticateAs(userA), "send_message", {
      p_client_id: clientId,
      p_group_id: g1,
      p_content: "mensagem repetida",
    });
    expect(second.id).toBe(first.id);

    const conv = await rpcOk<Conversation>(
      authenticateAs(userA),
      "get_conversation",
      { p_group_id: g1, p_limit: 50 },
    );
    // 2 fixture messages + 1 idempotent message = 3 messages total
    expect(conv.messages).toHaveLength(3);
  });

  it("send_message rejects empty content with invalid_argument", async () => {
    const code = await expectRpcError(
      authenticateAs(userA).rpc("send_message", {
        p_client_id: crypto.randomUUID(),
        p_group_id: g1,
        p_content: "",
      }),
    );
    expect(code).toBe("invalid_argument");
  });

  it.each(PUBLIC_TABLES)(
    "denies authenticated SELECT on table %s with code 42501",
    async (table) => {
      const { error } = await authenticateAs(userA).from(table).select("*").limit(1);
      expect(error).not.toBeNull();
      expect(error?.code).toBe("42501");
    },
  );

  it("denies anon SELECT on users and groups with code 42501", async () => {
    const anon = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { auth: { persistSession: false } },
    );
    for (const table of ["users", "groups"] as const) {
      const { error } = await anon.from(table).select("*").limit(1);
      expect(error).not.toBeNull();
      expect(error?.code).toBe("42501");
    }
  });

  it("pages every message exactly once when many share a created_at", async () => {
    // A dedicated group keeps the shared-timestamp rows away from the other
    // tests' fixtures.
    const pagingGroup = await createGroupWithMembers(userA, [userB], "Paginação");
    const total = 55;
    const sent: string[] = [];
    for (let i = 0; i < total; i++) {
      if (i % 25 === 0) {
        await resetRateLimit("chat_messages", `${userB.id}:${pagingGroup}`);
      }
      const row = await rpcOk<ChatMessage>(authenticateAs(userB), "send_message", {
        p_client_id: crypto.randomUUID(),
        p_group_id: pagingGroup,
        p_content: `mensagem ${i}`,
      });
      sent.push(row.id);
    }

    // Collapse most of them onto one instant so the id tiebreak is what makes
    // the cursor walk deterministic.
    await withPg((pg) =>
      pg.query(
        "update chat_messages set created_at = (select min(created_at) from chat_messages where group_id = $1) where group_id = $1 and id <> $2",
        [pagingGroup, sent[sent.length - 1]],
      ),
    );

    const seen: string[] = [];
    let cursor: PageCursorWire | null = null;
    let complete = false;
    let pages = 0;

    while (!complete) {
      const args: Record<string, unknown> = { p_group_id: pagingGroup, p_limit: 10 };
      if (cursor !== null) {
        args.p_message_before_created_at = cursor.createdAt;
        args.p_message_before_id = cursor.id;
      }
      const conv: Conversation = await rpcOk<Conversation>(
        authenticateAs(userA),
        "get_conversation",
        args,
      );
      seen.push(...conv.messages.map((m) => m.id));
      cursor = conv.messageCursor;
      complete = conv.messagesComplete;
      pages += 1;
      if (pages > 20) throw new Error("cursor walk failed to terminate");
    }

    expect(seen).toHaveLength(total);
    expect(new Set(seen).size).toBe(total);
    expect([...seen].sort()).toEqual([...sent].sort());
    // 55 rows at 10 per page: completion flips only on the final page.
    expect(pages).toBe(6);
  });

  it("walks every event exactly once when several share a created_at", async () => {
    // A dedicated group keeps the shared-timestamp events away from the
    // other tests' fixtures.
    const eventGroup = await createGroupWithMembers(userA, [userB], "Eventos");
    await createExpense(userA, {
      groupId: eventGroup,
      title: "Evento 1",
      totalCents: 2000,
      payload: equalSplitPayload([userA.id, userB.id], 2000),
    });
    await createExpense(userA, {
      groupId: eventGroup,
      title: "Evento 2",
      totalCents: 1000,
      payload: equalSplitPayload([userA.id, userB.id], 1000),
    });
    // B owes A for the first expense, so B can settle part of the debt.
    const settlement = await rpcOk<{ settlementId: string }>(
      authenticateAs(userB),
      "record_settlement",
      {
        p_operation_id: crypto.randomUUID(),
        p_group_id: eventGroup,
        p_from_user_id: userB.id,
        p_to_user_id: userA.id,
        p_amount_cents: 800,
      },
    );
    expect(settlement.settlementId).toBeTruthy();
    const third = await createExpense(userA, {
      groupId: eventGroup,
      title: "Evento 3",
      totalCents: 4000,
      payload: equalSplitPayload([userA.id, userB.id], 4000),
    });
    const edited = await rpcOk<{ eventId: number }>(authenticateAs(userA), "edit_expense", {
      p_expense_id: third.expenseId,
      p_expected_version_no: third.versionNo,
      p_occurred_on: "2026-02-01",
      p_title: "Evento 3 editado",
      p_merchant_name: null,
      p_expense_type: "single_amount",
      p_total_cents: 5000,
      p_service_fee_bps: 0,
      p_fixed_fee_cents: 0,
      p_payload: equalSplitPayload([userA.id, userB.id], 5000),
    });
    expect(edited.eventId).toBeGreaterThan(0);

    // Messages ride along in the same walk: their cursor pairing must stay
    // intact while the event cursor advances through its own ties.
    for (let i = 0; i < 5; i++) {
      await rpcOk<ChatMessage>(authenticateAs(userB), "send_message", {
        p_client_id: crypto.randomUUID(),
        p_group_id: eventGroup,
        p_content: `evento mensagem ${i}`,
      });
    }

    // Collapse every event except the newest onto one instant so the
    // (created_at, id) tiebreak decides the page boundaries.
    await withPg((pg) =>
      pg.query(
        "update group_events set created_at = (select min(created_at) from group_events where group_id = $1) where group_id = $1 and id <> (select max(id) from group_events where group_id = $1)",
        [eventGroup],
      ),
    );

    const expectedEvents = await withPg(async (pg) => {
      const result = await pg.query<{ id: string }>(
        "select id::text from group_events where group_id = $1 order by created_at desc, id desc",
        [eventGroup],
      );
      return result.rows.map((row) => row.id);
    });
    const expectedMessages = await withPg(async (pg) => {
      const result = await pg.query<{ id: string }>(
        "select id::text from chat_messages where group_id = $1 order by created_at desc, id desc",
        [eventGroup],
      );
      return result.rows.map((row) => row.id);
    });

    const seenEvents: string[] = [];
    const seenMessages: string[] = [];
    let eventCursor: PageCursorWire | null = null;
    let messageCursor: PageCursorWire | null = null;
    let eventsComplete = false;
    let messagesComplete = false;
    let pages = 0;

    while (!eventsComplete || !messagesComplete) {
      const args: Record<string, unknown> = { p_group_id: eventGroup, p_limit: 2 };
      if (!messagesComplete && messageCursor !== null) {
        args.p_message_before_created_at = messageCursor.createdAt;
        args.p_message_before_id = messageCursor.id;
      }
      if (!eventsComplete && eventCursor !== null) {
        args.p_event_before_created_at = eventCursor.createdAt;
        args.p_event_before_id = eventCursor.id;
      }
      const conv = await rpcOk<Conversation>(authenticateAs(userA), "get_conversation", args);
      // A completed stream answers with its first page again (its cursor is
      // null), so its rows are frozen once its complete flag flips.
      if (!messagesComplete) {
        seenMessages.push(...conv.messages.map((message) => message.id));
        messageCursor = conv.messageCursor;
        messagesComplete = conv.messagesComplete;
      }
      if (!eventsComplete) {
        seenEvents.push(...conv.events.map((event) => String(event.id)));
        eventCursor = conv.eventCursor;
        eventsComplete = conv.eventsComplete;
      }
      pages += 1;
      if (pages > 20) throw new Error("cursor walk failed to terminate");
    }

    expect(eventsComplete).toBe(true);
    expect(messagesComplete).toBe(true);
    expect(eventCursor).toBeNull();
    expect(messageCursor).toBeNull();
    expect(seenEvents).toEqual(expectedEvents);
    expect(new Set(seenEvents).size).toBe(expectedEvents.length);
    expect(seenMessages).toEqual(expectedMessages);
    expect(new Set(seenMessages).size).toBe(expectedMessages.length);
    // Seven events at two per page: four pages; the five messages finish in
    // three and the walk keeps going for the events alone.
    expect(pages).toBe(4);

    // get_activity pages by event id alone: its typed arg set is only
    // { p_before_id, p_limit } — a timestamp cursor cannot even compile —
    // so exercising the walk through the typed client proves the shape.
    // p_before_id is a required argument, so the first page starts above the
    // newest known id instead of relying on an absent cursor.
    const expectedActivity = await withPg(async (pg) => {
      const result = await pg.query<{ id: string }>(
        "select ev.id::text from group_events ev " +
          "where ev.group_id in " +
          "(select gm.group_id from group_members gm where gm.user_id = $1 and gm.status = 'accepted') " +
          "order by ev.id desc",
        [userA.id],
      );
      return result.rows.map((row) => row.id);
    });
    const seenActivity: string[] = [];
    if (expectedActivity.length > 0) {
      let beforeId = Number(expectedActivity[0]) + 1;
      for (;;) {
        const page = await rpcOk<GroupEvent[]>(
          authenticateAs(userA),
          "get_activity",
          { p_before_id: beforeId, p_limit: 2 },
        );
        if (page.length === 0) break;
        for (const event of page) {
          expect(seenActivity).not.toContain(String(event.id));
          seenActivity.push(String(event.id));
        }
        if (page.length < 2) break;
        beforeId = page[page.length - 1]!.id;
      }
    }
    expect(seenActivity).toEqual(expectedActivity);
  });
  it("validates incoming read watermarks and preserves tuple order", async () => {
    expect(
      await expectRpcError(
        authenticateAs(userX).rpc("mark_read", {
          p_group_id: g1,
          p_last_read_message_id: msgB.id,
        }),
      ),
    ).toBe("not_a_member");

    expect(
      await expectRpcError(
        authenticateAs(userA).rpc("mark_read", {
          p_group_id: g2,
          p_last_read_message_id: msgB.id,
        }),
      ),
    ).toBe("invalid_argument");

    expect(
      await expectRpcError(
        authenticateAs(userA).rpc("mark_read", {
          p_group_id: g1,
          p_last_read_message_id: msgA.id,
        }),
      ),
    ).toBe("invalid_argument");

    const older = await rpcOk<ChatMessage>(authenticateAs(userB), "send_message", {
      p_client_id: crypto.randomUUID(),
      p_group_id: g1,
      p_content: "watermark older",
    });
    const newer = await rpcOk<ChatMessage>(authenticateAs(userB), "send_message", {
      p_client_id: crypto.randomUUID(),
      p_group_id: g1,
      p_content: "watermark newer",
    });

    const mark = async (messageId: string) => {
      const { error } = await rpc(authenticateAs(userA), "mark_read", {
        p_group_id: g1,
        p_last_read_message_id: messageId,
      });
      expect(error).toBeNull();
    };

    await mark(newer.id);
    await mark(older.id);
    const receiptAfterOlder = await withPg(async (pg) => {
      const result = await pg.query<{ last_read_message_id: string }>(
        "select last_read_message_id from conversation_reads where user_id = $1 and group_id = $2",
        [userA.id, g1],
      );
      return result.rows[0]?.last_read_message_id;
    });
    expect(receiptAfterOlder).toBe(newer.id);

    const equalOne = await rpcOk<ChatMessage>(authenticateAs(userB), "send_message", {
      p_client_id: crypto.randomUUID(),
      p_group_id: g1,
      p_content: "same timestamp one",
    });
    const equalTwo = await rpcOk<ChatMessage>(authenticateAs(userB), "send_message", {
      p_client_id: crypto.randomUUID(),
      p_group_id: g1,
      p_content: "same timestamp two",
    });
    // The pair must share a timestamp strictly ahead of the existing receipt
    // watermark: only then does the first mark advance and the second one
    // exercise the equal-timestamp UUID tie-break instead of being rejected
    // as a regression.
    const sharedTimestamp = await withPg(async (pg) => {
      const result = await pg.query<{ shared: string }>(
        "select (now() + interval '1 hour')::text as shared",
      );
      return result.rows[0]!.shared;
    });
    await withPg((pg) =>
      pg.query(
        "update chat_messages set created_at = $1 where id = any($2::uuid[])",
        [sharedTimestamp, [equalOne.id, equalTwo.id]],
      ),
    );

    const [highId, lowId] =
      equalOne.id > equalTwo.id ? [equalOne.id, equalTwo.id] : [equalTwo.id, equalOne.id];
    await mark(highId);
    await mark(lowId);
    const receiptAfterEqualTimestamp = await withPg(async (pg) => {
      const result = await pg.query<{ last_read_message_id: string }>(
        "select last_read_message_id from conversation_reads where user_id = $1 and group_id = $2",
        [userA.id, g1],
      );
      return result.rows[0]?.last_read_message_id;
    });
    expect(receiptAfterEqualTimestamp).toBe(highId);

    const concurrent = await Promise.all([
      rpcOk<ChatMessage>(authenticateAs(userA), "send_message", {
        p_client_id: crypto.randomUUID(),
        p_group_id: g1,
        p_content: "concurrent A",
      }),
      rpcOk<ChatMessage>(authenticateAs(userB), "send_message", {
        p_client_id: crypto.randomUUID(),
        p_group_id: g1,
        p_content: "concurrent B",
      }),
    ]);
    const storedConcurrent = await withPg(async (pg) => {
      const result = await pg.query<{ id: string; created_at: string }>(
        "select id, created_at::text from chat_messages where id = any($1::uuid[]) order by created_at, id",
        [concurrent.map((message) => message.id)],
      );
      return result.rows;
    });
    expect(storedConcurrent).toHaveLength(2);
    expect(storedConcurrent[0]?.created_at).not.toBe(storedConcurrent[1]?.created_at);
  });
});
