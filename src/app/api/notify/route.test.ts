import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createMockSupabase } from "@/test/mock-supabase";
import { JsonObject } from "@/shared/kernel/wire";

const serverMock = createMockSupabase();
const adminMock = createMockSupabase();
const devicesHanded = new Map<string, unknown>();
const mockNotifyUser = vi.fn<
  (userId: string, payload: unknown, preview?: unknown) => Promise<{ sent: number; cleaned: number; failed: number }>
>(async () => ({ sent: 1, cleaned: 0, failed: 0 }));

vi.mock("@/shared/backend/supabase-server", () => ({
  createClient: vi.fn(async () => serverMock.client),
}));

vi.mock("@/shared/backend/supabase-admin", () => ({
  createAdminClient: vi.fn(() => scopedAdminClient()),
}));

const mockEnforceRateLimit = vi.fn<(bucket: string, subject: string) => Promise<void>>(async () => {});
vi.mock("@/shared/backend/rate-limit", () => ({
  enforceRateLimit: (bucket: string, subject: string) => mockEnforceRateLimit(bucket, subject),
}));

vi.mock("@/notifications/server/notify-user", () => ({
  notifyUser: (userId: string, payload: unknown, devices: unknown, preview?: unknown) => {
    devicesHanded.set(userId, devices);
    return preview === undefined ? mockNotifyUser(userId, payload) : mockNotifyUser(userId, payload, preview);
  },
}));

import { POST } from "./route";
import { AppError } from "@/shared/backend/api-error";

function eventRowFor(id: number) {
  return {
    id,
    group_id: "group-1",
    actor_id: "ana",
    kind: "nudge" as const,
    ledger_expense_id: null,
    ledger_settlement_id: null,
    ledger_seq: null,
    subject_user_id: "bob",
    payload: { amountCents: 1000 },
    created_at: "2026-09-06T12:00:00Z",
    notified_at: null,
  };
}

interface MockQueryResult {
  data: unknown;
  error: unknown;
}

function memberRow(
  userId: string,
  status: "accepted" | "invited" = "accepted",
  preferences: Record<string, boolean> = {},
  archivedAt: string | null = null,
) {
  return {
    group_id: "group-1",
    user_id: userId,
    status,
    archived_at: archivedAt,
    users: { notification_preferences: preferences },
  };
}

// The shared mock resolves queued rows verbatim, but /api/notify scopes its
// group_members read with .eq("group_id", …). Mirror PostgREST here so the
// seeded rows are narrowed by the query the way they are in production.
function filteringChain(chain: object, filters: Array<[string, unknown]>): unknown {
  return new Proxy(chain, {
    get(target, key) {
      if (key === "then") {
        // The mock's chain proxies are thenable but statically opaque; they
        // always resolve to the queued MockQueryResult.
        const thenable = target as PromiseLike<MockQueryResult>;
        return (onFulfilled?: (value: MockQueryResult) => unknown, onRejected?: (reason: unknown) => unknown) =>
          Promise.resolve(thenable).then((result) => {
            const data = Array.isArray(result.data)
              ? result.data.filter(
                  (row) => isMemberRow(row) && filters.every(([column, value]) => row[column] === value),
                )
              : result.data;
            const narrowed: MockQueryResult = { ...result, data };
            return onFulfilled ? onFulfilled(narrowed) : narrowed;
          }, onRejected);
      }
      if (key === "eq") {
        return (column: string, value: unknown) => {
          filters.push([column, value]);
          const recordEq = Reflect.get(target, key, target);
          return filteringChain(recordEq(column, value), filters);
        };
      }
      const value = Reflect.get(target, key, target);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => filteringChain(Reflect.apply(value, target, args), filters);
    },
  });
}

function isMemberRow(value: unknown): value is Record<string, unknown> {
  return JsonObject.safeParse(value).success;
}

function scopedAdminClient(): SupabaseClient {
  const client: SupabaseClient = adminMock.client;
  return new Proxy(client, {
    get(target, key) {
      if (key !== "from") return Reflect.get(target, key, target);
      return (table: string) => {
        const chain = target.from(table);
        return table === "group_members" ? filteringChain(chain, []) : chain;
      };
    },
  }) as unknown as SupabaseClient;
}

function makeRequest(body?: unknown): Request {
  if (body === undefined) {
    return new Request("http://localhost/api/notify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "bad{json",
    });
  }
  return new Request("http://localhost/api/notify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/notify", () => {
  beforeEach(() => {
    serverMock.reset();
    adminMock.reset();
    mockNotifyUser.mockClear();
    devicesHanded.clear();
    mockEnforceRateLimit.mockReset();
    mockEnforceRateLimit.mockResolvedValue(undefined);
    mockNotifyUser.mockResolvedValue({ sent: 1, cleaned: 0, failed: 0 });
  });

  it("returns 401 when not authenticated", async () => {
    const res = await POST(makeRequest({ eventId: 1 }));
    expect(res.status).toBe(401);
    const json = await res.json();
    expect(json.error).toBe("Não autenticado");
  });

  it("returns 400 for invalid JSON", async () => {
    serverMock.setUser({ id: "user-1" });
    const res = await POST(makeRequest());
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe("JSON inválido");
  });

  it("returns 400 when eventId is missing", async () => {
    serverMock.setUser({ id: "user-1" });
    const res = await POST(makeRequest({}));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe("eventId inválido");
  });

  it("returns 400 when eventId is not a number", async () => {
    serverMock.setUser({ id: "user-1" });
    const res = await POST(makeRequest({ eventId: "not-a-number" }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe("eventId inválido");
  });

  it("returns 400 when eventId is a float", async () => {
    serverMock.setUser({ id: "user-1" });
    const res = await POST(makeRequest({ eventId: 1.5 }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe("eventId inválido");
  });

  it("returns 400 when the body is not an object carrying an eventId", async () => {
    serverMock.setUser({ id: "user-1" });
    for (const body of [[], null, "text", 7, { eventId: null }, { eventId: "1" }]) {
      const res = await POST(makeRequest(body));
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe("eventId inválido");
    }
  });

  it.each([0, -1, 2 ** 53])("accepts the integer eventId %s", async (eventId) => {
    serverMock.setUser({ id: "user-1" });
    adminMock.onTable("group_events", { data: null });

    const res = await POST(makeRequest({ eventId }));
    expect(res.status).toBe(204);
  });

  it("returns 204 when the claim update returns no row", async () => {
    serverMock.setUser({ id: "user-1" });
    adminMock.onTable("group_events", { data: null });

    const res = await POST(makeRequest({ eventId: 1 }));
    expect(res.status).toBe(204);
  });

  it("answers 500 and releases nothing when the claim read fails", async () => {
    serverMock.setUser({ id: "user-1" });
    adminMock.onTable("group_events", {
      error: { message: "claim read failed" },
    });

    const res = await POST(makeRequest({ eventId: 1 }));
    expect(res.status).toBe(500);
    expect(mockNotifyUser).not.toHaveBeenCalled();
    const updates = adminMock.findCalls("group_events", "update");
    expect(updates.map((call) => call.args[0])).not.toContainEqual({ notified_at: null });
  });

  it("returns 200 { sent } for expense_created event", async () => {
    serverMock.setUser({ id: "ana" });

    const eventRow = {
      id: 101,
      group_id: "group-1",
      actor_id: "ana",
      kind: "expense_created" as const,
      ledger_expense_id: "ledger-expense-1",
      ledger_settlement_id: null,
      ledger_seq: 7,
      subject_user_id: null,
      payload: {},
      created_at: "2026-09-06T12:00:00Z",
      notified_at: null,
    };

    const groupRow = {
      id: "group-1",
      kind: "regular",
    };

    adminMock.onTable("group_events", { data: eventRow });
    adminMock.onTable("groups", { data: groupRow });
    adminMock.onTable("group_members", {
      data: [memberRow("ana"), memberRow("bruno"), memberRow("carol")],
    });

    const res = await POST(makeRequest({ eventId: 101 }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toMatchObject({ sent: 2 });

    // expense_created notifies accepted members except the actor
    expect(mockNotifyUser).toHaveBeenCalledTimes(2);
    const expected = {
      title: "Dividimos",
      body: "Nova atividade em um grupo",
      url: "/app/bill/ledger-expense-1",
      tag: "event-101",
    };
    expect(mockNotifyUser).toHaveBeenNthCalledWith(1, "bruno", expected);
    expect(mockNotifyUser).toHaveBeenNthCalledWith(2, "carol", expected);
    for (const table of ["expenses", "expense_versions", "current_expense_participants", "ledger_settlements"]) {
      expect(adminMock.findCalls(table)).toEqual([]);
    }
  });

  it("notifies only the event group's members, once each", async () => {
    serverMock.setUser({ id: "ana" });

    const eventRow = {
      id: 107,
      group_id: "group-1",
      actor_id: "ana",
      kind: "expense_created" as const,
      ledger_expense_id: "ledger-expense-1",
      ledger_settlement_id: null,
      ledger_seq: 7,
      subject_user_id: null,
      payload: {},
      created_at: "2026-09-06T12:00:00Z",
      notified_at: null,
    };

    adminMock.onTable("group_events", { data: eventRow });
    adminMock.onTable("groups", {
      data: { id: "group-1", kind: "regular" },
    });
    // Two disjoint groups: the event lives in group-1, carol also has a row
    // in group-2, and mallory is an accepted member of group-2 only.
    adminMock.onTable("group_members", {
      data: [
        memberRow("bruno"),
        memberRow("carol"),
        { ...memberRow("carol"), group_id: "group-2" },
        { ...memberRow("mallory"), group_id: "group-2" },
      ],
    });

    const res = await POST(makeRequest({ eventId: 107 }));
    expect(res.status).toBe(200);

    // The member read is scoped to the event's group…
    expect(adminMock.findCalls("group_members", "eq")).toContainEqual(
      expect.objectContaining({ args: ["group_id", "group-1"] }),
    );

    // …so only group-1's accepted members are pushed, once each: never the
    // group-2 outsider, and carol is not pushed twice for her second row.
    const targets = mockNotifyUser.mock.calls.map((call) => call[0]);
    expect(targets).toEqual(["bruno", "carol"]);
  });

  it("pushes to a recipient at most once per event", async () => {
    serverMock.setUser({ id: "ana" });

    const eventRow = {
      id: 108,
      group_id: "group-1",
      actor_id: "ana",
      kind: "expense_created" as const,
      ledger_expense_id: "ledger-expense-1",
      ledger_settlement_id: null,
      ledger_seq: 7,
      subject_user_id: null,
      payload: {},
      created_at: "2026-09-06T12:00:00Z",
      notified_at: null,
    };

    adminMock.onTable("group_events", { data: eventRow });
    adminMock.onTable("groups", {
      data: { id: "group-1", kind: "regular" },
    });
    // Duplicated membership rows for carol: the fan-out collapses them.
    adminMock.onTable("group_members", {
      data: [memberRow("bruno"), memberRow("carol"), memberRow("carol")],
    });

    const res = await POST(makeRequest({ eventId: 108 }));
    expect(res.status).toBe(200);

    const targets = mockNotifyUser.mock.calls.map((call) => call[0]);
    expect(targets).toEqual(["bruno", "carol"]);
  });

  it("delivers money events to archived accepted members", async () => {
    serverMock.setUser({ id: "ana" });

    const eventRow = {
      id: 109,
      group_id: "group-1",
      actor_id: "ana",
      kind: "expense_created" as const,
      ledger_expense_id: "ledger-expense-1",
      ledger_settlement_id: null,
      ledger_seq: 7,
      subject_user_id: null,
      payload: {},
      created_at: "2026-09-06T12:00:00Z",
      notified_at: null,
    };

    adminMock.onTable("group_events", { data: eventRow });
    adminMock.onTable("groups", {
      data: { id: "group-1", kind: "regular" },
    });
    adminMock.onTable("group_members", {
      data: [memberRow("bruno"), memberRow("carol", "accepted", {}, "2026-09-10T08:00:00Z")],
    });

    const res = await POST(makeRequest({ eventId: 109 }));
    expect(res.status).toBe(200);

    const targets = mockNotifyUser.mock.calls.map((call) => call[0]);
    expect(targets).toEqual(["bruno", "carol"]);
  });

  it("skips archived members for non-money events", async () => {
    serverMock.setUser({ id: "ana" });

    const eventRow = {
      id: 110,
      group_id: "group-1",
      actor_id: "ana",
      kind: "member_joined" as const,
      ledger_expense_id: null,
      ledger_settlement_id: null,
      ledger_seq: null,
      subject_user_id: null,
      payload: {},
      created_at: "2026-09-06T12:00:00Z",
      notified_at: null,
    };

    adminMock.onTable("group_events", { data: eventRow });
    adminMock.onTable("groups", {
      data: { id: "group-1", kind: "regular" },
    });
    adminMock.onTable("group_members", {
      data: [memberRow("bruno"), memberRow("carol", "accepted", {}, "2026-09-10T08:00:00Z")],
    });

    const res = await POST(makeRequest({ eventId: 110 }));
    expect(res.status).toBe(200);

    const targets = mockNotifyUser.mock.calls.map((call) => call[0]);
    expect(targets).toEqual(["bruno"]);
  });

  it("filters expense_created recipients by preferences", async () => {
    serverMock.setUser({ id: "ana" });

    const eventRow = {
      id: 101,
      group_id: "group-1",
      actor_id: "ana",
      kind: "expense_created" as const,
      ledger_expense_id: "ledger-expense-1",
      ledger_settlement_id: null,
      ledger_seq: 7,
      subject_user_id: null,
      payload: {},
      created_at: "2026-09-06T12:00:00Z",
      notified_at: null,
    };

    const groupRow = {
      id: "group-1",
      kind: "regular",
    };

    adminMock.onTable("group_events", { data: eventRow });
    adminMock.onTable("groups", { data: groupRow });
    adminMock.onTable("group_members", {
      data: [memberRow("ana"), memberRow("bruno", "accepted", { expenses: false }), memberRow("carol")],
    });

    const res = await POST(makeRequest({ eventId: 101 }));
    expect(res.status).toBe(200);
    const json = await res.json();
    // Only carol notified; bruno filtered out by preference
    expect(json).toMatchObject({ sent: 1 });
    expect(mockNotifyUser).toHaveBeenCalledTimes(1);
    expect(mockNotifyUser).toHaveBeenCalledWith("carol", {
      title: "Dividimos",
      body: "Nova atividade em um grupo",
      url: "/app/bill/ledger-expense-1",
      tag: "event-101",
    });
  });

  it("sends settlement_recorded to only subject_user_id", async () => {
    serverMock.setUser({ id: "ana" });

    const eventRow = {
      id: 102,
      group_id: "group-1",
      actor_id: "ana",
      kind: "settlement_recorded" as const,
      ledger_expense_id: null,
      ledger_settlement_id: "ledger-settlement-1",
      ledger_seq: 7,
      subject_user_id: "bruno",
      payload: {},
      created_at: "2026-09-06T12:00:00Z",
      notified_at: null,
    };

    const groupRow = {
      id: "group-1",
      kind: "regular",
    };

    adminMock.onTable("group_events", { data: eventRow });
    adminMock.onTable("groups", { data: groupRow });
    adminMock.onTable("group_members", {
      data: [memberRow("ana"), memberRow("bruno")],
    });

    const res = await POST(makeRequest({ eventId: 102 }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toMatchObject({ sent: 1 });

    // settlement_recorded sends only to subject_user_id
    expect(mockNotifyUser).toHaveBeenCalledTimes(1);
    expect(mockNotifyUser).toHaveBeenCalledWith("bruno", {
      title: "Dividimos",
      body: "Nova atividade em um grupo",
      url: "/app",
      tag: "event-102",
    });
  });

  it("sends member_invited to payload.userIds", async () => {
    serverMock.setUser({ id: "ana" });

    const eventRow = {
      id: 103,
      group_id: "group-1",
      actor_id: "ana",
      kind: "member_invited" as const,
      ledger_expense_id: null,
      ledger_settlement_id: null,
      ledger_seq: null,
      subject_user_id: null,
      payload: { userIds: ["david", "eva"] },
      created_at: "2026-09-06T12:00:00Z",
      notified_at: null,
    };

    const groupRow = {
      id: "group-1",
      kind: "regular",
    };

    adminMock.onTable("group_events", { data: eventRow });
    adminMock.onTable("groups", { data: groupRow });
    adminMock.onTable("group_members", {
      data: [memberRow("ana"), memberRow("david", "invited"), memberRow("eva", "invited")],
    });

    const res = await POST(makeRequest({ eventId: 103 }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toMatchObject({ sent: 2 });

    // member_invited sends to payload.userIds regardless of status
    expect(mockNotifyUser).toHaveBeenCalledTimes(2);
    const expected = {
      title: "Dividimos",
      body: "Você recebeu um convite",
      url: "/app/groups/group-1",
      tag: "event-103",
    };
    expect(mockNotifyUser).toHaveBeenNthCalledWith(1, "david", expected);
    expect(mockNotifyUser).toHaveBeenNthCalledWith(2, "eva", expected);
  });

  it("aggregates sent count from multiple notifyUser calls", async () => {
    serverMock.setUser({ id: "ana" });

    mockNotifyUser.mockResolvedValueOnce({ sent: 2, cleaned: 0, failed: 0 });
    mockNotifyUser.mockResolvedValueOnce({ sent: 1, cleaned: 0, failed: 0 });

    const eventRow = {
      id: 104,
      group_id: "group-1",
      actor_id: "ana",
      kind: "expense_created" as const,
      ledger_expense_id: "ledger-expense-1",
      ledger_settlement_id: null,
      ledger_seq: 7,
      subject_user_id: null,
      payload: {},
      created_at: "2026-09-06T12:00:00Z",
      notified_at: null,
    };

    const groupRow = {
      id: "group-1",
      kind: "regular",
    };

    adminMock.onTable("group_events", { data: eventRow });
    adminMock.onTable("groups", { data: groupRow });
    adminMock.onTable("group_members", {
      data: [memberRow("ana"), memberRow("bruno"), memberRow("carol")],
    });

    const res = await POST(makeRequest({ eventId: 104 }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toMatchObject({ sent: 3 });
  });

  it("fails the dispatch and releases the claim when it throws after claiming", async () => {
    serverMock.setUser({ id: "ana" });

    const eventRow = {
      id: 105,
      group_id: "group-1",
      actor_id: "ana",
      kind: "expense_created" as const,
      ledger_expense_id: "ledger-expense-1",
      ledger_settlement_id: null,
      ledger_seq: 7,
      subject_user_id: null,
      payload: {},
      created_at: "2026-09-06T12:00:00Z",
      notified_at: null,
    };

    adminMock.onTable("group_events", { data: eventRow });
    adminMock.onTable("groups", { error: { message: "group read failed" } });

    const res = await POST(makeRequest({ eventId: 105 }));
    // A dispatch that reached nobody is not a success.
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ sent: 0, failed: 1 });

    // The claim is released so the same event can be dispatched again.
    const updates = adminMock.findCalls("group_events", "update");
    expect(updates.at(-1)?.args[0]).toEqual({ notified_at: null });
  });

  it("releases the claim when transport delivery fails after claiming", async () => {
    serverMock.setUser({ id: "ana" });
    mockNotifyUser.mockResolvedValue({ sent: 0, cleaned: 0, failed: 1 });

    adminMock.onTable("group_events", { data: eventRowFor(130) });
    adminMock.onTable("groups", { data: { id: "group-1", kind: "group" } });
    adminMock.onTable("group_members", {
      data: [memberRow("ana", "accepted", { nudges: true }), memberRow("bob", "accepted", { nudges: true })],
    });
    const res = await POST(makeRequest({ eventId: 130 }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ sent: 0, failed: 1 });

    const updates = adminMock.findCalls("group_events", "update");
    expect(updates).toHaveLength(2);
    expect(updates.at(-1)?.args[0]).toEqual({ notified_at: null });
  });

  it("treats an opted-out nudge as a terminal suppression", async () => {
    serverMock.setUser({ id: "ana" });
    adminMock.onTable("group_events", { data: eventRowFor(131) });
    adminMock.onTable("groups", { data: { id: "group-1", kind: "group" } });
    adminMock.onTable("group_members", {
      data: [memberRow("ana"), memberRow("bob", "accepted", { nudges: false })],
    });

    const res = await POST(makeRequest({ eventId: 131 }));

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      sent: 0,
      cleaned: 0,
      failed: 0,
      recipients: 0,
      skipped: 0,
    });
    expect(mockNotifyUser).not.toHaveBeenCalled();
    expect(adminMock.findCalls("group_events", "update")).toHaveLength(1);
  });

  it("suppresses push to a recipient who blocked the actor and keeps delivering to the rest", async () => {
    serverMock.setUser({ id: "ana" });

    adminMock.onTable("group_events", {
      data: {
        id: 141,
        group_id: "group-1",
        actor_id: "ana",
        kind: "expense_created" as const,
        ledger_expense_id: "ledger-expense-1",
        ledger_settlement_id: null,
        ledger_seq: 7,
        subject_user_id: null,
        payload: {},
        created_at: "2026-09-06T12:00:00Z",
        notified_at: null,
      },
    });
    adminMock.onTable("groups", { data: { id: "group-1", kind: "group" } });
    adminMock.onTable("group_members", {
      data: [memberRow("ana"), memberRow("bruno"), memberRow("carol")],
    });
    adminMock.onRpc("get_push_blockers", { data: ["bruno"] });

    const res = await POST(makeRequest({ eventId: 141 }));

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ sent: 1, recipients: 1 });
    expect(mockNotifyUser).toHaveBeenCalledTimes(1);
    expect(mockNotifyUser).toHaveBeenCalledWith("carol", {
      title: "Dividimos",
      body: "Nova atividade em um grupo",
      url: "/app/bill/ledger-expense-1",
      tag: "event-141",
    });
  });

  it("keeps the claim consumed when every target is blocked", async () => {
    serverMock.setUser({ id: "ana" });

    adminMock.onTable("group_events", {
      data: {
        id: 142,
        group_id: "group-1",
        actor_id: "ana",
        kind: "expense_created" as const,
        ledger_expense_id: "ledger-expense-1",
        ledger_settlement_id: null,
        ledger_seq: 7,
        subject_user_id: null,
        payload: {},
        created_at: "2026-09-06T12:00:00Z",
        notified_at: null,
      },
    });
    adminMock.onTable("groups", { data: { id: "group-1", kind: "group" } });
    adminMock.onTable("group_members", {
      data: [memberRow("ana"), memberRow("bruno"), memberRow("carol")],
    });
    adminMock.onRpc("get_push_blockers", { data: ["bruno", "carol"] });

    const res = await POST(makeRequest({ eventId: 142 }));

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      sent: 0,
      cleaned: 0,
      failed: 0,
      recipients: 0,
      skipped: 0,
    });
    expect(mockNotifyUser).not.toHaveBeenCalled();
    expect(adminMock.findCalls("group_events", "update")).toHaveLength(1);
  });

  it("treats a failed member read as no recipients with the claim consumed", async () => {
    serverMock.setUser({ id: "ana" });

    adminMock.onTable("group_events", {
      data: {
        id: 144,
        group_id: "group-1",
        actor_id: "ana",
        kind: "expense_created" as const,
        ledger_expense_id: "ledger-expense-1",
        ledger_settlement_id: null,
        ledger_seq: 7,
        subject_user_id: null,
        payload: {},
        created_at: "2026-09-06T12:00:00Z",
        notified_at: null,
      },
    });
    adminMock.onTable("groups", { data: { id: "group-1", kind: "group" } });
    adminMock.onTable("group_members", {
      error: { message: "member read failed" },
    });
    adminMock.onRpc("get_push_blockers", { data: [] });

    const res = await POST(makeRequest({ eventId: 144 }));

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ sent: 0, recipients: 0 });
    expect(mockNotifyUser).not.toHaveBeenCalled();
    expect(adminMock.findCalls("group_events", "update")).toHaveLength(1);
  });

  it("answers 500 and releases the claim when the blocker read fails", async () => {
    serverMock.setUser({ id: "ana" });

    adminMock.onTable("group_events", {
      data: {
        id: 143,
        group_id: "group-1",
        actor_id: "ana",
        kind: "expense_created" as const,
        ledger_expense_id: "ledger-expense-1",
        ledger_settlement_id: null,
        ledger_seq: 7,
        subject_user_id: null,
        payload: {},
        created_at: "2026-09-06T12:00:00Z",
        notified_at: null,
      },
    });
    adminMock.onTable("groups", { data: { id: "group-1", kind: "group" } });
    adminMock.onTable("group_members", {
      data: [memberRow("ana"), memberRow("bruno")],
    });
    adminMock.onRpc("get_push_blockers", {
      error: { message: "blocker read failed" },
    });

    const res = await POST(makeRequest({ eventId: 143 }));

    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ sent: 0, failed: 1 });
    expect(mockNotifyUser).not.toHaveBeenCalled();

    const updates = adminMock.findCalls("group_events", "update");
    expect(updates).toHaveLength(2);
    expect(updates.at(-1)?.args[0]).toEqual({ notified_at: null });
  });

  it("answers 404 and sends nothing when the group was deleted after the claim", async () => {
    serverMock.setUser({ id: "ana" });

    adminMock.onTable("group_events", { data: eventRowFor(144) });
    adminMock.onTable("groups", { data: null, error: null });

    const res = await POST(makeRequest({ eventId: 144 }));

    expect(res.status).toBe(404);
    expect(mockNotifyUser).not.toHaveBeenCalled();
  });

  it("keeps expense pushes generic and never reads participant shares", async () => {
    serverMock.setUser({ id: "ana" });

    const eventRow = {
      id: 106,
      group_id: "group-1",
      actor_id: "ana",
      kind: "expense_created" as const,
      ledger_expense_id: "ledger-expense-1",
      ledger_settlement_id: null,
      ledger_seq: 7,
      subject_user_id: null,
      payload: {},
      created_at: "2026-09-06T12:00:00Z",
      notified_at: null,
    };

    const groupRow = {
      id: "group-1",
      kind: "regular",
    };

    adminMock.onTable("group_events", { data: eventRow });
    adminMock.onTable("groups", { data: groupRow });
    adminMock.onTable("group_members", {
      data: [memberRow("ana"), memberRow("bruno")],
    });
    adminMock.onTable("current_expense_participants", {
      data: [{ user_id: "bruno", share_cents: 12345 }],
    });

    const res = await POST(makeRequest({ eventId: 106 }));
    expect(res.status).toBe(200);
    expect(mockNotifyUser).toHaveBeenCalledTimes(1);
    expect(mockNotifyUser).toHaveBeenCalledWith("bruno", {
      title: "Dividimos",
      body: "Nova atividade em um grupo",
      url: "/app/bill/ledger-expense-1",
      tag: "event-106",
    });
    expect(adminMock.findCalls("current_expense_participants")).toEqual([]);
  });

  it("answers 429 and sends nothing when the actor's dispatch budget is spent", async () => {
    serverMock.setUser({ id: "ana" });
    mockEnforceRateLimit.mockImplementation(async (bucket) => {
      if (bucket === "push.send") {
        throw new AppError("RATE_LIMIT_EXCEEDED", "limite");
      }
    });

    adminMock.onTable("group_events", { data: eventRowFor(140) });

    const res = await POST(makeRequest({ eventId: 140 }));
    expect(res.status).toBe(429);
    expect(mockNotifyUser).not.toHaveBeenCalled();
    // The claim is released so a retry after the window can dispatch.
    const updates = adminMock.findCalls("group_events", "update");
    expect(updates.at(-1)?.args[0]).toEqual({ notified_at: null });
  });

  it("answers 503 and sends nothing when the limiter cannot decide", async () => {
    serverMock.setUser({ id: "ana" });
    mockEnforceRateLimit.mockRejectedValue(new AppError("RATE_LIMIT_UNAVAILABLE", "indisponível"));

    adminMock.onTable("group_events", { data: eventRowFor(141) });

    const res = await POST(makeRequest({ eventId: 141 }));
    expect(res.status).toBe(503);
    expect(mockNotifyUser).not.toHaveBeenCalled();
  });

  it("skips only the recipient whose pair budget is spent", async () => {
    serverMock.setUser({ id: "ana" });
    mockEnforceRateLimit.mockImplementation(async (bucket, subject) => {
      if (bucket === "push.send-pair" && subject === "ana:david") {
        throw new AppError("RATE_LIMIT_EXCEEDED", "limite");
      }
    });

    adminMock.onTable("group_events", {
      data: {
        ...eventRowFor(142),
        kind: "member_invited" as const,
        subject_user_id: null,
        payload: { userIds: ["david", "eva"] },
      },
    });
    adminMock.onTable("groups", { data: { id: "group-1", kind: "regular" } });
    adminMock.onTable("group_members", {
      data: [memberRow("ana"), memberRow("david", "invited"), memberRow("eva", "invited")],
    });

    const res = await POST(makeRequest({ eventId: 142 }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ skipped: 1 });

    const notified = mockNotifyUser.mock.calls.map((call) => call[0]);
    expect(notified).toContain("eva");
    expect(notified).not.toContain("david");
  });

  describe("devices", () => {
    beforeEach(() => {
      serverMock.setUser({ id: "ana" });
      adminMock.onTable("group_events", {
        data: {
          ...eventRowFor(143),
          kind: "expense_created",
          ledger_expense_id: "ledger-expense-1",
          subject_user_id: null,
        },
      });
      adminMock.onTable("groups", { data: { id: "group-1", kind: "regular" } });
      adminMock.onTable("group_members", { data: [memberRow("ana"), memberRow("bruno"), memberRow("carol")] });
    });

    it("reads everyone's with one query and hands each person their own", async () => {
      const phone = { id: "phone", subscription_encrypted: "sealed", channel: "fcm", endpoint_digest: "\\xab" };
      adminMock.onTable("push_subscriptions", { data: [{ ...phone, user_id: "carol" }] });

      await POST(makeRequest({ eventId: 143 }));

      expect(adminMock.findCalls("push_subscriptions", "in").map(({ args }) => args)).toEqual([
        ["user_id", ["bruno", "carol"]],
      ]);
      expect(Object.fromEntries(devicesHanded)).toEqual({ bruno: [], carol: [phone] });
    });

    it("counts everyone as failed and releases the event when they cannot be read", async () => {
      adminMock.onTable("push_subscriptions", { error: { message: "db error" } });

      const res = await POST(makeRequest({ eventId: 143 }));

      expect(await res.json()).toEqual({ sent: 0, cleaned: 0, failed: 2, recipients: 2, skipped: 0 });
      expect(mockNotifyUser).not.toHaveBeenCalled();
      expect(adminMock.findCalls("group_events", "update").at(-1)?.args[0]).toEqual({ notified_at: null });
    });
  });

  describe("encrypted ledger events", () => {
    const GENERIC = { title: "Dividimos", body: "Nova atividade em uma conversa" };

    function ledgerEventRow(input: {
      id: number;
      actorId: string;
      kind: "expense_created" | "settlement_recorded" | "settlement_voided";
    }) {
      const expense = input.kind === "expense_created";
      return {
        id: input.id,
        group_id: "group-1",
        actor_id: input.actorId,
        kind: input.kind,
        ledger_expense_id: expense ? "ledger-expense-1" : null,
        ledger_settlement_id: expense ? null : "ledger-settlement-1",
        ledger_seq: 12,
        subject_user_id: null,
        payload: {},
        created_at: "2026-11-26T12:00:00Z",
        notified_at: null,
      };
    }

    function seedGroup(eventRow: unknown, members: unknown[]): void {
      adminMock.onTable("group_events", { data: eventRow });
      adminMock.onTable("groups", { data: { id: "group-1", kind: "dm" } });
      adminMock.onTable("group_members", { data: members });
    }

    it("pushes generic text for an expense and never reads its title or shares", async () => {
      serverMock.setUser({ id: "ana" });
      seedGroup(ledgerEventRow({ id: 201, actorId: "ana", kind: "expense_created" }), [
        memberRow("ana"),
        memberRow("bruno"),
        memberRow("carol", "invited"),
        memberRow("david", "accepted", {}, "2026-11-01"),
        memberRow("eva", "accepted", { expenses: false }),
      ]);

      const res = await POST(makeRequest({ eventId: 201 }));

      expect(await res.json()).toMatchObject({ sent: 2, recipients: 2 });
      expect(mockNotifyUser.mock.calls).toEqual([
        ["bruno", { ...GENERIC, url: "/app/bill/ledger-expense-1", tag: "event-201" }],
        ["david", { ...GENERIC, url: "/app/bill/ledger-expense-1", tag: "event-201" }],
      ]);
      for (const table of ["expenses", "expense_versions", "current_expense_participants", "ledger_settlements"]) {
        expect(adminMock.findCalls(table)).toEqual([]);
      }
    });

    it("reaches the actor's counterparty for a payment or its void, whoever records it", async () => {
      const parties = { from_kind: "user", from_id: "ana", to_user_id: "bruno" };
      serverMock.setUser({ id: "ana" });
      seedGroup(ledgerEventRow({ id: 202, actorId: "ana", kind: "settlement_recorded" }), [
        memberRow("ana"),
        memberRow("bruno"),
      ]);
      adminMock.onTable("ledger_settlements", { data: parties });
      await POST(makeRequest({ eventId: 202 }));

      serverMock.setUser({ id: "bruno" });
      seedGroup(
        { ...ledgerEventRow({ id: 203, actorId: "bruno", kind: "settlement_voided" }), subject_user_id: "ana" },
        [memberRow("ana"), memberRow("bruno")],
      );
      await POST(makeRequest({ eventId: 203 }));

      expect(mockNotifyUser.mock.calls).toEqual([
        ["bruno", { ...GENERIC, url: "/app", tag: "event-202" }],
        ["ana", { ...GENERIC, url: "/app", tag: "event-203" }],
      ]);
      expect(adminMock.findCalls("ledger_settlements", "eq").map(({ args }) => args)).toEqual([
        ["id", "ledger-settlement-1"],
      ]);
    });

    it("reaches nobody when a creditor records a guest's payment, and keeps the claim", async () => {
      serverMock.setUser({ id: "bruno" });
      seedGroup(ledgerEventRow({ id: 204, actorId: "bruno", kind: "settlement_recorded" }), [
        memberRow("ana"),
        memberRow("bruno"),
      ]);
      adminMock.onTable("ledger_settlements", {
        data: { from_kind: "guest", from_id: "guest-1", to_user_id: "bruno" },
      });

      const res = await POST(makeRequest({ eventId: 204 }));

      expect(await res.json()).toEqual({ sent: 0, cleaned: 0, failed: 0, recipients: 0, skipped: 0 });
      expect(mockNotifyUser).not.toHaveBeenCalled();
      expect(adminMock.findCalls("group_events", "update")).toHaveLength(1);
    });

    it("keeps an older expense, captured before its ledger position, generic", async () => {
      serverMock.setUser({ id: "ana" });
      seedGroup({ ...ledgerEventRow({ id: 205, actorId: "ana", kind: "expense_created" }), ledger_seq: null }, [
        memberRow("ana"),
        memberRow("bruno"),
      ]);

      const res = await POST(makeRequest({ eventId: 205 }));

      expect(await res.json()).toMatchObject({ sent: 1, recipients: 1 });
      expect(mockNotifyUser.mock.calls).toEqual([
        ["bruno", { ...GENERIC, url: "/app/bill/ledger-expense-1", tag: "event-205" }],
      ]);
      for (const table of ["expenses", "expense_versions", "current_expense_participants", "ledger_settlements"]) {
        expect(adminMock.findCalls(table)).toEqual([]);
      }
    });

    it("routes an older payment, captured before its ledger position, to the counterparty", async () => {
      serverMock.setUser({ id: "ana" });
      seedGroup({ ...ledgerEventRow({ id: 206, actorId: "ana", kind: "settlement_recorded" }), ledger_seq: null }, [
        memberRow("ana"),
        memberRow("bruno"),
      ]);
      adminMock.onTable("ledger_settlements", { data: { from_kind: "user", from_id: "ana", to_user_id: "bruno" } });

      const res = await POST(makeRequest({ eventId: 206 }));

      expect(await res.json()).toMatchObject({ sent: 1, recipients: 1 });
      expect(mockNotifyUser.mock.calls).toEqual([["bruno", { ...GENERIC, url: "/app", tag: "event-206" }]]);
      expect(adminMock.findCalls("ledger_settlements", "eq").map(({ args }) => args)).toEqual([
        ["id", "ledger-settlement-1"],
      ]);
    });

    it.each(["expense_created", "settlement_recorded", "guest_claimed"] as const)(
      "keeps a historical %s without a ledger reference silent, with the claim consumed",
      async (kind) => {
        serverMock.setUser({ id: "ana" });
        seedGroup(
          {
            id: 207,
            group_id: "group-1",
            actor_id: "ana",
            kind,
            ledger_expense_id: null,
            ledger_settlement_id: null,
            ledger_seq: null,
            subject_user_id: "bruno",
            payload: {},
            created_at: "2026-11-26T12:00:00Z",
            notified_at: null,
          },
          [memberRow("ana"), memberRow("bruno")],
        );

        const res = await POST(makeRequest({ eventId: 207 }));

        expect(await res.json()).toEqual({ sent: 0, cleaned: 0, failed: 0, recipients: 0, skipped: 0 });
        expect(mockNotifyUser).not.toHaveBeenCalled();
        expect(adminMock.findCalls("group_events", "update")).toHaveLength(1);
        for (const table of ["expenses", "expense_versions", "current_expense_participants", "ledger_settlements"]) {
          expect(adminMock.findCalls(table)).toEqual([]);
        }
      },
    );

    it("sends a ledger guest claim as generic text to members other than the claimant", async () => {
      serverMock.setUser({ id: "bruno" });
      seedGroup(
        {
          id: 208,
          group_id: "group-1",
          actor_id: "bruno",
          kind: "guest_claimed",
          ledger_expense_id: "ledger-expense-1",
          ledger_settlement_id: null,
          ledger_seq: 12,
          subject_user_id: "bruno",
          payload: {},
          created_at: "2026-11-26T12:00:00Z",
          notified_at: null,
        },
        [memberRow("ana"), memberRow("bruno"), memberRow("carol")],
      );

      const res = await POST(makeRequest({ eventId: 208 }));

      expect(await res.json()).toMatchObject({ sent: 2, recipients: 2 });
      expect(mockNotifyUser.mock.calls).toEqual([
        ["ana", { ...GENERIC, url: "/app/bill/ledger-expense-1", tag: "event-208" }],
        ["carol", { ...GENERIC, url: "/app/bill/ledger-expense-1", tag: "event-208" }],
      ]);
    });
  });

  describe("structural generic notifications", () => {
    it("reads only group kind, epoch, ids and notification preferences without fetching names or content", async () => {
      serverMock.setUser({ id: "ana" });
      adminMock.onTable("group_events", {
        data: {
          ...eventRowFor(300),
          kind: "assignment_room_opened" as const,
          subject_user_id: null,
          payload: { roomId: "room-1", title: "Churrasco VIP", totalCents: 45000 },
        },
      });
      adminMock.onTable("groups", { data: { id: "group-1", kind: "group" } });
      adminMock.onTable("group_members", { data: [memberRow("ana"), memberRow("bruno")] });

      const res = await POST(makeRequest({ eventId: 300 }));

      expect(res.status).toBe(200);
      expect(adminMock.findCalls("groups", "select")).toEqual([
        expect.objectContaining({ args: ["id, kind, current_epoch"] }),
      ]);
      expect(adminMock.findCalls("group_members", "select")).toEqual([
        expect.objectContaining({
          args: ["user_id, status, archived_at, users!group_members_user_id_fkey ( notification_preferences )"],
        }),
      ]);
      for (const table of [
        "expenses",
        "expense_versions",
        "current_expense_participants",
        "ledger_settlements",
        "assignment_rooms",
        "chat_messages",
      ]) {
        expect(adminMock.findCalls(table)).toEqual([]);
      }
      expect(mockNotifyUser.mock.calls).toEqual([
        [
          "bruno",
          { title: "Dividimos", body: "Divisão de itens disponível", url: "/app/groups/group-1", tag: "event-300" },
        ],
      ]);
    });

    it("pushes generic invite copy for DM invitations and respects groups preferences", async () => {
      serverMock.setUser({ id: "ana" });
      adminMock.onTable("group_events", {
        data: {
          ...eventRowFor(301),
          kind: "member_invited" as const,
          subject_user_id: "bruno",
          payload: { userIds: ["bruno", "carol"] },
        },
      });
      adminMock.onTable("groups", { data: { id: "group-1", kind: "dm" } });
      adminMock.onTable("group_members", {
        data: [memberRow("ana"), memberRow("bruno", "invited"), memberRow("carol", "invited", { groups: false })],
      });

      const res = await POST(makeRequest({ eventId: 301 }));

      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ sent: 1, recipients: 1 });
      expect(mockNotifyUser.mock.calls).toEqual([
        [
          "bruno",
          { title: "Dividimos", body: "Você recebeu um convite", url: "/app/conversations/ana", tag: "event-301" },
        ],
      ]);
    });

    it("suppresses room announcement pushes when expenses notifications are disabled", async () => {
      serverMock.setUser({ id: "ana" });
      adminMock.onTable("group_events", {
        data: {
          ...eventRowFor(302),
          kind: "assignment_room_opened" as const,
          subject_user_id: null,
          payload: { roomId: "room-1", title: "Jantar Secreto", totalCents: 9900 },
        },
      });
      adminMock.onTable("groups", { data: { id: "group-1", kind: "group" } });
      adminMock.onTable("group_members", {
        data: [memberRow("ana"), memberRow("bruno", "accepted", { expenses: false })],
      });

      const res = await POST(makeRequest({ eventId: 302 }));

      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ sent: 0, recipients: 0 });
      expect(mockNotifyUser).not.toHaveBeenCalled();
    });

    it("pushes generic group or conversation copy for nudges without names or amounts", async () => {
      serverMock.setUser({ id: "ana" });
      adminMock.onTable("group_events", { data: eventRowFor(303) });
      adminMock.onTable("groups", { data: { id: "group-1", kind: "group" } });
      adminMock.onTable("group_members", { data: [memberRow("ana"), memberRow("bob")] });
      await POST(makeRequest({ eventId: 303 }));

      adminMock.onTable("group_events", { data: eventRowFor(304) });
      adminMock.onTable("groups", { data: { id: "group-1", kind: "dm" } });
      adminMock.onTable("group_members", { data: [memberRow("ana"), memberRow("bob")] });
      await POST(makeRequest({ eventId: 304 }));

      expect(mockNotifyUser.mock.calls).toEqual([
        ["bob", { title: "Dividimos", body: "Nova atividade em um grupo", url: "/app", tag: "event-303" }],
        ["bob", { title: "Dividimos", body: "Nova atividade em uma conversa", url: "/app", tag: "event-304" }],
      ]);
    });

    it("pushes generic copy for membership changes without actor, subject or group names", async () => {
      serverMock.setUser({ id: "ana" });
      adminMock.onTable("group_events", {
        data: { ...eventRowFor(305), kind: "member_removed" as const, subject_user_id: "bruno", payload: {} },
      });
      adminMock.onTable("groups", { data: { id: "group-1", kind: "group" } });
      adminMock.onTable("group_members", { data: [memberRow("ana"), memberRow("bruno"), memberRow("carol")] });

      const res = await POST(makeRequest({ eventId: 305 }));

      expect(res.status).toBe(200);
      expect(mockNotifyUser.mock.calls).toEqual([
        [
          "carol",
          { title: "Dividimos", body: "Nova atividade em um grupo", url: "/app/groups/group-1", tag: "event-305" },
        ],
      ]);
    });
  });

  describe("sealed web preview", () => {
    const namespace = "https://project.example.supabase.co";
    const sealed = {
      v: 1,
      groupId: "group-1",
      epoch: 3,
      eventId: 401,
      kind: "nudge",
      ct: "Y3Q",
    };

    function seed(group: { id: string; kind: string; current_epoch: number }) {
      adminMock.onTable("group_events", { data: eventRowFor(401) });
      adminMock.onTable("groups", { data: group });
      adminMock.onTable("group_members", {
        data: [memberRow("ana"), memberRow("bob")],
      });
    }

    beforeEach(() => {
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", namespace);
      serverMock.setUser({ id: "ana" });
    });

    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it("gives the web preview of a bound nudge to its recipient", async () => {
      seed({ id: "group-1", kind: "group", current_epoch: 3 });

      const res = await POST(makeRequest({ eventId: 401, sealed }));

      expect(res.status).toBe(200);
      expect(mockNotifyUser.mock.calls).toEqual([
        [
          "bob",
          { title: "Dividimos", body: "Nova atividade em um grupo", url: "/app", tag: "event-401" },
          { namespace, sealed },
        ],
      ]);
    });

    it("withholds the preview when the group has moved to another epoch", async () => {
      seed({ id: "group-1", kind: "group", current_epoch: 4 });

      await POST(makeRequest({ eventId: 401, sealed }));

      expect(mockNotifyUser.mock.calls.map((call) => call.length)).toEqual([2]);
    });

    it("withholds the preview when the envelope names another event, group, kind or epoch", async () => {
      const mismatches = [
        { ...sealed, eventId: 402 },
        { ...sealed, groupId: "group-2" },
        { ...sealed, kind: "settlement_recorded" },
        { ...sealed, epoch: 2 },
      ];
      for (const mismatch of mismatches) {
        mockNotifyUser.mockClear();
        seed({ id: "group-1", kind: "group", current_epoch: 3 });

        const res = await POST(makeRequest({ eventId: 401, sealed: mismatch }));

        expect(res.status).toBe(200);
        expect(mockNotifyUser.mock.calls.map((call) => call.length)).toEqual([2]);
      }
    });

    it("withholds the preview for a DM", async () => {
      seed({ id: "group-1", kind: "dm", current_epoch: 3 });

      await POST(makeRequest({ eventId: 401, sealed }));

      expect(mockNotifyUser.mock.calls.map((call) => call.length)).toEqual([2]);
    });

    it("never previews a member_invited event, even when the envelope matches it", async () => {
      adminMock.onTable("group_events", {
        data: {
          ...eventRowFor(401),
          kind: "member_invited" as const,
          subject_user_id: null,
          payload: { userIds: ["bob"] },
        },
      });
      adminMock.onTable("groups", { data: { id: "group-1", kind: "group", current_epoch: 3 } });
      adminMock.onTable("group_members", {
        data: [memberRow("ana"), memberRow("bob")],
      });

      const res = await POST(makeRequest({ eventId: 401, sealed: { ...sealed, kind: "member_invited" } }));

      expect(res.status).toBe(200);
      expect(mockNotifyUser.mock.calls.length).toBeGreaterThan(0);
      expect(mockNotifyUser.mock.calls.every((call) => call.length === 2)).toBe(true);
    });

    it("withholds the preview when the envelope is malformed, without refusing the event", async () => {
      seed({ id: "group-1", kind: "group", current_epoch: 3 });

      const res = await POST(makeRequest({ eventId: 401, sealed: { ...sealed, ct: "!!" } }));

      expect(res.status).toBe(200);
      expect(mockNotifyUser.mock.calls.map((call) => call.length)).toEqual([2]);
    });

    it("answers 500 and releases the claim when the storage namespace is not configured", async () => {
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
      seed({ id: "group-1", kind: "group", current_epoch: 3 });

      const res = await POST(makeRequest({ eventId: 401, sealed }));

      expect(res.status).toBe(500);
      expect(mockNotifyUser).not.toHaveBeenCalled();
      const updates = adminMock.findCalls("group_events", "update");
      expect(updates.at(-1)?.args[0]).toEqual({ notified_at: null });
    });
  });
});
