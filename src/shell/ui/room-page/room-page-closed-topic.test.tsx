import { cleanup, render, screen } from "@testing-library/react";
import { createClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRoomRuntime } from "@/rooms/application/reset-rooms";
import { writeCredentials } from "@/rooms/infrastructure/room-credentials";
import { rememberRoomGuide } from "@/rooms/infrastructure/room-guide-storage";
import { sealCreateRoomDraft } from "@/rooms/infrastructure/room-write-args";
import { toBase64Url, toPgBytea } from "@/shared/kernel/bytes";
import { useAppStore } from "@/store/app-store";
import { RealtimeServer } from "@/test/realtime-server";
import { RoomPageClient } from "./room-page-client";

const ROOM_ID = "21461628-5214-4616-8285-214616285214";
const HOST_ID = "21461628-5214-4616-8285-2146162852b1";
const HOST_SEAT = "21461628-5214-4616-8285-2146162852c1";
const NIVALDO_SEAT = "21461628-5214-4616-8285-2146162852c2";
const NIVALDO_TOKEN = `armm1_${"N".repeat(43)}`;
const ROOM_KEY = new Uint8Array(32).fill(146);
const SUBTOPIC = `assignment:${ROOM_ID}:one`;
const TOPIC = `realtime:${SUBTOPIC}`;
const REOPENED_WITHIN = { timeout: 5_000 };

const noView: (role: "host" | "participant") => unknown = () => null;

const realtime = new RealtimeServer();
const server = { revision: 0, picked: [] as string[], items: [] as string[], view: noView };

async function answer(name: string, args: Record<string, unknown>) {
  if (name !== "get_assignment_room" && name !== "refresh_assignment_room_member") {
    throw new Error(`unexpected rpc ${name}`);
  }
  return { data: server.view(args.p_member_token ? "participant" : "host"), error: null, status: 200 };
}

vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn(), push: vi.fn() }) }));
vi.mock("@supabase/ssr", () => ({
  createBrowserClient: () => {
    const client = createClient("http://localhost:54321", "test-anon-key", {
      accessToken: async () => "session-token",
      realtime: { transport: realtime.transport },
    });
    return {
      rpc: answer,
      channel: client.channel.bind(client),
      removeChannel: client.removeChannel.bind(client),
      realtime: client.realtime,
      auth: {
        getSession: () => Promise.resolve({ data: { session: { user: { id: HOST_ID } } }, error: null }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
      },
    };
  },
}));

async function seedRoom() {
  const draft = await sealCreateRoomDraft(
    {
      groupTarget: { kind: "new", name: "Quintal da Odete" },
      header: {
        title: "Quintal da Odete",
        occurredOn: "2026-12-26",
        serviceFeeBasisPoints: 0,
        fixedFeeCents: 0,
        discountCents: 0,
      },
      items: [
        {
          description: "Caldo de sururu",
          quantityMilliunits: 1_000,
          unitPriceCents: 2_146,
          totalPriceCents: 2_146,
          splitMode: "shared",
        },
        {
          description: "Torresmo",
          quantityMilliunits: 1_000,
          unitPriceCents: 1_628,
          totalPriceCents: 1_628,
          splitMode: "shared",
        },
      ],
      participants: [
        { id: HOST_SEAT, displayName: "Jurema Falcão", userId: HOST_ID },
        { id: NIVALDO_SEAT, displayName: "Nivaldo", userId: null },
      ],
    },
    ROOM_ID,
    ROOM_KEY,
  );
  server.items = draft.items.map(({ id }) => id);
  server.view = (role) => {
    const room = {
      id: ROOM_ID,
      revision: server.revision,
      status: "open",
      headerCt: toPgBytea(draft.headerCt),
      summaryCt: toPgBytea(draft.summaryCt),
      selfParticipantId: role === "host" ? HOST_SEAT : NIVALDO_SEAT,
      items: draft.items.map(({ id, ct }, ordinal) => ({
        id,
        ordinal,
        revision: 1,
        quantityMilliunits: 1_000,
        ct: toPgBytea(ct),
        splitMode: "shared",
      })),
      participants: draft.people.map(({ id, ct }, ordinal) => ({
        id,
        ordinal,
        isGuest: id !== HOST_SEAT,
        removed: false,
        erased: false,
        done: false,
        personCt: toPgBytea(ct),
      })),
      claims: server.picked.map((itemId) => ({ itemId, participantId: NIVALDO_SEAT, ticks: 120_000 })),
      topic: SUBTOPIC,
    };
    if (role === "participant") return { role, room };
    return {
      role,
      room,
      groupTarget: { kind: "new" },
      participantRefs: [
        { participantId: HOST_SEAT, kind: "user", id: HOST_ID },
        { participantId: NIVALDO_SEAT, kind: "guest", id: null },
      ],
    };
  };
}

function nivaldoPicks(itemIndex: number) {
  server.picked = [...server.picked, server.items[itemIndex]];
  server.revision += 1;
  realtime.broadcast(TOPIC, "assignment", { revision: server.revision });
}

async function openLiveRoom() {
  render(<RoomPageClient roomId={ROOM_ID} />);
  await screen.findByText("Caldo de sururu", {}, REOPENED_WITHIN);
  await roomIsLive();
}

async function roomIsLive() {
  await vi.waitFor(() => {
    expect(realtime.hears(TOPIC)).toBe(true);
    expect(screen.queryByText("Reconectando…")).toBeNull();
  }, REOPENED_WITHIN);
}

function setVisibility(value: DocumentVisibilityState) {
  Object.defineProperty(document, "visibilityState", { configurable: true, value });
  document.dispatchEvent(new Event("visibilitychange"));
}

describe("a room whose live topic the server closed when the session token expired", () => {
  beforeEach(async () => {
    vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => undefined);
    localStorage.clear();
    rememberRoomGuide("host");
    resetRoomRuntime();
    realtime.joins = [];
    Object.assign(server, { revision: 21, picked: [] });
    useAppStore.setState({
      me: {
        id: HOST_ID,
        handle: "jurema",
        name: "Jurema Falcão",
        avatarUrl: null,
        email: "jurema@example.com",
        isBot: false,
        onboarded: true,
        notificationPreferences: {},
      },
    });
    writeCredentials(ROOM_ID, { roomKey: toBase64Url(ROOM_KEY) });
    await seedRoom();
  });

  afterEach(() => {
    cleanup();
    setVisibility("visible");
  });

  it("shows the host what a guest picked while it was closed, and what they pick next", async () => {
    await openLiveRoom();

    realtime.close(TOPIC);
    nivaldoPicks(0);

    expect(await screen.findAllByText("De Nivaldo", {}, REOPENED_WITHIN)).toHaveLength(1);
    await roomIsLive();
    nivaldoPicks(1);
    await vi.waitFor(() => expect(screen.getAllByText("De Nivaldo")).toHaveLength(2), REOPENED_WITHIN);
  });

  it("says it is reconnecting from the moment the topic closes", async () => {
    await openLiveRoom();

    realtime.close(TOPIC);

    expect(await screen.findByText("Reconectando…")).toBeVisible();
    await roomIsLive();
  });

  it("keeps following the room after the host comes back from another app", async () => {
    await openLiveRoom();
    setVisibility("hidden");
    realtime.close(TOPIC);
    nivaldoPicks(1);

    setVisibility("visible");

    expect(await screen.findAllByText("De Nivaldo", {}, REOPENED_WITHIN)).toHaveLength(1);
    await roomIsLive();
    nivaldoPicks(0);
    await vi.waitFor(() => expect(screen.getAllByText("De Nivaldo")).toHaveLength(2), REOPENED_WITHIN);
  });

  it("keeps a guest following the room", async () => {
    writeCredentials(ROOM_ID, { memberToken: NIVALDO_TOKEN, roomKey: toBase64Url(ROOM_KEY) });
    await openLiveRoom();
    expect(screen.queryByText("De você")).toBeNull();

    realtime.close(TOPIC);
    nivaldoPicks(0);

    expect(await screen.findAllByText("De você", {}, REOPENED_WITHIN)).toHaveLength(1);
  });

  it("stays out of the topic when the host leaves the screen before it opens again", async () => {
    await openLiveRoom();
    expect(realtime.joins).toEqual([TOPIC]);

    realtime.close(TOPIC);
    await screen.findByText("Reconectando…");
    cleanup();
    const reopenWasDue = Promise.withResolvers<void>();
    setTimeout(reopenWasDue.resolve, 1_500);
    await reopenWasDue.promise;

    expect(realtime.joins).toEqual([TOPIC]);
    expect(realtime.hears(TOPIC)).toBe(false);
  });
});
