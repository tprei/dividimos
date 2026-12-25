import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient, type SupabaseClient, type WebSocketLike } from "@supabase/supabase-js";
import * as z from "zod/mini";
import { loadGroup } from "@/groups/application/load-group";
import type * as LoadGroupModule from "@/groups/application/load-group";
import { subscribeDeviceApproval } from "@/keys/application/watch-device-approvals";
import type { Me } from "@/people/domain/person";
import type { Database } from "@/shared/backend/database";
import { getSupabase } from "@/shared/backend/rpc";
import { useAppStore } from "@/store/app-store";
import { startLiveUpdates } from "./live-updates";
import { catchUpStartUp } from "./start-up";
import type * as StartUpModule from "./start-up";

vi.mock("@/shared/backend/rpc", () => ({ getSupabase: vi.fn(), rpc: vi.fn() }));
vi.mock("@/groups/application/load-group", async (importOriginal) => ({
  ...(await importOriginal<typeof LoadGroupModule>()),
  loadGroup: vi.fn(async () => {}),
}));
vi.mock("@/rooms/application/load-rooms", () => ({
  loadMyOpenRooms: vi.fn(async () => {}),
  loadHostedRooms: vi.fn(async () => {}),
}));
vi.mock("./start-up", async (importOriginal) => ({
  ...(await importOriginal<typeof StartUpModule>()),
  catchUpStartUp: vi.fn(async () => {}),
}));

const PushSchema = z.tuple([z.nullable(z.string()), z.nullable(z.string()), z.string(), z.string(), z.unknown()]);

const GROUP = "00000000-0000-4000-8000-000000000001";
const GROUP_TOPIC = `realtime:group:${GROUP}`;
const me: Me = {
  id: "00000000-0000-4000-8000-000000000002",
  handle: "taina",
  name: "Tainá Lacerda",
  avatarUrl: null,
  isBot: false,
  email: "taina@example.com",
  onboarded: true,
  notificationPreferences: { expenses: true, settlements: true, messages: true },
};
const USER_TOPIC = `realtime:user:${me.id}`;

class RealtimeServer {
  oneWayMs = 0;
  stalledUntil = 0;
  closesEveryJoin = false;
  joins: string[] = [];
  private joinRefs = new Map<string, string | null>();
  private socket: FakeSocket | null = null;

  open(socket: FakeSocket): void {
    this.socket = socket;
    this.joinRefs.clear();
  }

  dropSignal(): void {
    this.socket?.close();
  }

  stall(durationMs: number): void {
    this.stalledUntil = Date.now() + durationMs;
  }

  carry(socket: FakeSocket, deliver: () => void): void {
    const wait = Math.max(0, this.stalledUntil - Date.now()) + this.oneWayMs;
    setTimeout(() => {
      if (socket.readyState === socket.OPEN) deliver();
    }, wait);
  }

  receive(text: string): void {
    const [joinRef, ref, topic, event] = PushSchema.parse(JSON.parse(text));
    if (event === "phx_join") {
      this.joins.push(topic);
      const replaced = this.joinRefs.get(topic);
      this.joinRefs.set(topic, joinRef);
      this.push([joinRef, ref, topic, "phx_reply", { status: "ok", response: { postgres_changes: [] } }]);
      if (replaced !== undefined) this.push([replaced, replaced, topic, "phx_close", {}]);
      if (this.closesEveryJoin) this.close(topic);
      return;
    }
    this.push([joinRef, ref, topic, "phx_reply", { status: "ok", response: {} }]);
    if (event === "phx_leave" && this.joinRefs.get(topic) === joinRef) this.close(topic);
  }

  close(topic: string): void {
    const joinRef = this.joinRefs.get(topic);
    this.joinRefs.delete(topic);
    this.push([joinRef, joinRef, topic, "phx_close", {}]);
  }

  broadcast(topic: string, event: string, payload: unknown): void {
    if (!this.joinRefs.has(topic)) return;
    this.push([null, null, topic, "broadcast", { type: "broadcast", event, payload }]);
  }

  private push(message: unknown[]): void {
    const socket = this.socket;
    if (socket === null) return;
    this.carry(socket, () => socket.onmessage?.(new MessageEvent("message", { data: JSON.stringify(message) })));
  }
}

let server = new RealtimeServer();

class FakeSocket implements WebSocketLike {
  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;
  readonly protocol = "";
  readonly url: string;
  readyState = 0;
  onopen: WebSocketLike["onopen"] = null;
  onmessage: WebSocketLike["onmessage"] = null;
  onclose: WebSocketLike["onclose"] = null;
  onerror: WebSocketLike["onerror"] = null;

  constructor(address: string | URL) {
    this.url = String(address);
    setTimeout(() => {
      this.readyState = this.OPEN;
      server.open(this);
      this.onopen?.(new Event("open"));
    }, 0);
  }

  send(data: string): void {
    server.carry(this, () => server.receive(data));
  }

  close(): void {
    this.readyState = this.CLOSING;
    setTimeout(() => {
      this.readyState = this.CLOSED;
      this.onclose?.(Object.assign(new Event("close"), { code: 1000, reason: "", wasClean: true }));
    }, 0);
  }

  addEventListener(): void {}
  removeEventListener(): void {}
}

describe("live topics that close without the app leaving them", () => {
  let client: SupabaseClient<Database>;
  let stop: () => void = () => {};

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    server = new RealtimeServer();
    client = createClient<Database>("http://localhost:54321", "test-anon-key", {
      accessToken: async () => "session-token",
      realtime: { transport: FakeSocket },
    });
    vi.mocked(getSupabase).mockReturnValue(client);
    useAppStore.getState().reset();
    useAppStore.setState({ me, groupOrder: [GROUP] });
  });

  afterEach(async () => {
    stop();
    await vi.advanceTimersByTimeAsync(1_000);
    vi.useRealTimers();
  });

  async function expectBothTopicsHeard(): Promise<void> {
    vi.mocked(loadGroup).mockClear();
    vi.mocked(catchUpStartUp).mockClear();
    server.broadcast(GROUP_TOPIC, "ledger", { group_id: GROUP, ledger_version: 7, event_id: 31 });
    server.broadcast(USER_TOPIC, "membership", { group_id: GROUP });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(loadGroup).toHaveBeenCalledExactlyOnceWith(GROUP);
    expect(catchUpStartUp).toHaveBeenCalledOnce();
  }

  it("hears both topics after a first join with no answer and a retry answered after the next one was due", async () => {
    server.oneWayMs = 1_250;
    server.stall(11_300);
    stop = startLiveUpdates();
    await vi.advanceTimersByTimeAsync(40_000);

    await expectBothTopicsHeard();

    server.joins = [];
    await vi.advanceTimersByTimeAsync(60_000);
    expect(server.joins).toEqual([]);
  });

  it("hears both topics after the signal dropped while they were joining", async () => {
    server.oneWayMs = 200;
    stop = startLiveUpdates();
    await vi.advanceTimersByTimeAsync(100);
    server.dropSignal();
    await vi.advanceTimersByTimeAsync(30_000);

    await expectBothTopicsHeard();
  });

  it("reads what a topic missed while it was closed", async () => {
    stop = startLiveUpdates();
    await vi.advanceTimersByTimeAsync(1_000);
    vi.mocked(loadGroup).mockClear();

    server.close(GROUP_TOPIC);
    await vi.advanceTimersByTimeAsync(3_000);

    expect(loadGroup).toHaveBeenCalledExactlyOnceWith(GROUP);
  });

  it("hears both topics after the server closed them", async () => {
    stop = startLiveUpdates();
    await vi.advanceTimersByTimeAsync(1_000);

    server.close(GROUP_TOPIC);
    server.close(USER_TOPIC);
    await vi.advanceTimersByTimeAsync(3_000);

    await expectBothTopicsHeard();
  });

  it("tries about once a second while the server closes every join, and hears both topics once it stops", async () => {
    server.closesEveryJoin = true;
    stop = startLiveUpdates();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(server.joins.filter((topic) => topic === GROUP_TOPIC).length).toBeLessThanOrEqual(11);

    server.closesEveryJoin = false;
    await vi.advanceTimersByTimeAsync(5_000);
    await expectBothTopicsHeard();
  });

  it("stays out of topics the app left", async () => {
    stop = startLiveUpdates();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(server.joins.toSorted()).toEqual([GROUP_TOPIC, USER_TOPIC]);

    server.joins = [];
    useAppStore.setState({ groupOrder: [] });
    await vi.advanceTimersByTimeAsync(30_000);
    stop();
    await vi.advanceTimersByTimeAsync(30_000);

    expect(server.joins).toEqual([]);
  });

  it("tells a phone waiting for approval about it after its topic closed during a slow retry", async () => {
    vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible" }));
    try {
      const hint = vi.fn();
      const requestId = "11111111-1111-4111-8111-111111111111";
      server.oneWayMs = 1_250;
      server.stall(11_300);
      stop = subscribeDeviceApproval(me.id, hint);
      await vi.advanceTimersByTimeAsync(40_000);

      server.broadcast(USER_TOPIC, "device_approval", { request_id: requestId });
      await vi.advanceTimersByTimeAsync(5_000);

      expect(hint).toHaveBeenLastCalledWith(requestId);
    } finally {
      stop();
      stop = () => {};
      vi.unstubAllGlobals();
    }
  });
});
