import "fake-indexeddb/auto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadGroup } from "@/groups/application/load-group";
import type * as ReadGroupModule from "@/groups/application/read-group";
import type { Database } from "@/shared/backend/database";
import { getSupabase, rpc } from "@/shared/backend/rpc";
import { startNewSession } from "@/shared/backend/session";
import { invalidateReadAttempts, readInFlight } from "@/store/read-status";
import { useAppStore } from "@/store/app-store";
import { me, member, snapshot } from "@/test/store-fixtures";
import "./connect-contexts";
import { startLiveUpdates } from "./live-updates";

vi.mock("@/shared/backend/rpc", () => ({ getSupabase: vi.fn(), rpc: vi.fn(), rpcVoid: vi.fn() }));
vi.mock("./start-up", () => ({ catchUpStartUp: vi.fn(async () => {}) }));
vi.mock("@/groups/application/read-group", async (importOriginal) => ({
  ...(await importOriginal<typeof ReadGroupModule>()),
  moneyCaughtUp: () => true,
}));

const PORTFOLIO = "get_ledger_portfolio_since";
const ROOMS = "list_my_open_assignment_rooms";

class FakeChannel {
  private report: (status: string) => void = () => {};

  on(): this {
    return this;
  }

  subscribe(report: (status: string) => void): this {
    this.report = report;
    return this;
  }

  emitStatus(status: string): void {
    this.report(status);
  }
}

describe("a dropped connection that comes back", () => {
  let channels: Map<string, FakeChannel>;
  let requests: string[];
  let unanswered: Array<() => void>;
  let stop: () => void = () => {};

  beforeEach(() => {
    startNewSession();
    invalidateReadAttempts();
    useAppStore.getState().reset();
    channels = new Map();
    requests = [];
    unanswered = [];
    vi.mocked(getSupabase).mockReturnValue({
      channel: (topic: string) => {
        const channel = new FakeChannel();
        channels.set(topic, channel);
        return channel;
      },
      removeChannel: async () => "ok",
      realtime: { isDisconnecting: () => false },
    } as unknown as SupabaseClient<Database>);
    vi.mocked(rpc).mockImplementation((name) => {
      requests.push(name);
      const { promise, resolve } = Promise.withResolvers<never>();
      const groups = Object.keys(useAppStore.getState().groups).map((groupId) => ({
        groupId,
        digest: "0".repeat(32),
        currentEpoch: 1,
        change: null,
      }));
      unanswered.push(() => resolve((name === PORTFOLIO ? { groups } : []) as never));
      return promise;
    });
  });

  afterEach(() => {
    stop();
  });

  function joinGroups(count: number): FakeChannel[] {
    const ids = Array.from({ length: count }, (_, index) => `group-${index + 1}`);
    useAppStore.setState({
      me,
      groupOrder: ids,
      groups: Object.fromEntries(ids.map((id) => [id, snapshot(id, { members: [member(me.id, "accepted")] })])),
    });
    stop = startLiveUpdates();
    const topics = ids.map((id) => {
      const topic = channels.get(`group:${id}`);
      if (topic === undefined) throw new Error(`no topic for ${id}`);
      return topic;
    });
    for (const topic of topics) topic.emitStatus("SUBSCRIBED");
    expect(requests).toEqual([]);
    for (const topic of topics) topic.emitStatus("CHANNEL_ERROR");
    return topics;
  }

  function answerAll(): void {
    for (const answer of unanswered.splice(0)) answer();
  }

  it.each([2, 12])("reads %i groups with the same four requests", async (count) => {
    const topics = joinGroups(count);

    for (const topic of topics) topic.emitStatus("SUBSCRIBED");

    await vi.waitFor(() => expect(requests.toSorted()).toEqual([PORTFOLIO, ROOMS]));
    answerAll();
    await vi.waitFor(() => expect(unanswered).toHaveLength(2));
    answerAll();
    await vi.waitFor(() => expect(readInFlight("ledgerPortfolio")).toBe(false));
    expect(requests.toSorted()).toEqual([PORTFOLIO, PORTFOLIO, ROOMS, ROOMS]);
  });

  it("reads a group again when its own read left before its topic came back", async () => {
    const [topic] = joinGroups(1);
    const metadataReads = () => requests.filter((name) => name === "get_group_ledger_metadata").length;
    void loadGroup("group-1").catch(() => undefined);
    await vi.waitFor(() => expect(metadataReads()).toBe(1));

    topic.emitStatus("SUBSCRIBED");
    answerAll();

    await vi.waitFor(() => expect(metadataReads()).toBe(2));
  });

  it("asks again after the last topic is back, so nothing sent in between is missed", async () => {
    const [first, last] = joinGroups(2);
    const portfolioReads = () => requests.filter((name) => name === PORTFOLIO).length;

    first.emitStatus("SUBSCRIBED");
    await vi.waitFor(() => expect(portfolioReads()).toBe(1));
    last.emitStatus("SUBSCRIBED");
    expect(portfolioReads()).toBe(1);
    answerAll();

    await vi.waitFor(() => expect(portfolioReads()).toBe(2));
  });
});
