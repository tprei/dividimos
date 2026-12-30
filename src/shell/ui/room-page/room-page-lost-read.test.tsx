import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type * as FinalizeRoomModule from "@/rooms/application/finalize-room";
import { resetRoomRuntime } from "@/rooms/application/reset-rooms";
import { useRoomStore } from "@/rooms/application/room-store";
import { writeCredentials } from "@/rooms/infrastructure/room-credentials";
import { sealCreateRoomDraft } from "@/rooms/infrastructure/room-write-args";
import { pendingLeavesSettled } from "@/shared/backend/realtime-channels";
import { toBase64Url, toPgBytea } from "@/shared/kernel/bytes";
import { useAppStore } from "@/store/app-store";
import { RealtimeServer } from "@/test/realtime-server";
import { RoomPageClient } from "./room-page-client";

const ROOM_ID = "25783253-6925-4783-8536-925783253692";
const HOST_ID = "25783253-6925-4783-8536-9257832536b1";
const NAMES = ["Rosalva Teles", "Nilton", "Dagmar", "Everaldo", "Ivone", "Cícero", "Marlene"];
const SEATS = NAMES.map((_, index) => `25783253-6925-4783-8536-9257832536c${index}`);
const [HOST_SEAT, NILTON_SEAT] = SEATS;
const ROOM_KEY = new Uint8Array(32).fill(25);
const SUBTOPIC = `assignment:${ROOM_ID}:one`;
const TOPIC = `realtime:${SUBTOPIC}`;
const NO_SIGNAL = { data: null, error: { message: "TypeError: Failed to fetch" }, status: 0 };
const WITHIN = { timeout: 5_000 };

const noView: () => unknown = () => null;

const mocks = vi.hoisted(() => ({ finalize: vi.fn<typeof FinalizeRoomModule.finalizeRoom>() }));
const realtime = new RealtimeServer();
const server = {
  revision: 0,
  status: "open",
  niltonPicked: false,
  offline: false,
  readsToLose: 0,
  readsLost: 0,
  reads: 0,
  view: noView,
  joinersReadsToLose: 0,
  joinersReadsToHang: 0,
  joinersReadsLost: 0,
};

async function answer(name: string) {
  switch (name) {
    case "get_assignment_room":
      if (server.offline || server.readsToLose > 0) {
        server.readsToLose = Math.max(0, server.readsToLose - 1);
        server.readsLost += 1;
        return NO_SIGNAL;
      }
      server.reads += 1;
      return { data: server.view(), error: null, status: 200 };
    case "get_room_finalization_participants":
      if (server.offline || server.joinersReadsToLose > 0) {
        server.joinersReadsToLose = Math.max(0, server.joinersReadsToLose - 1);
        server.joinersReadsLost += 1;
        return NO_SIGNAL;
      }
      if (server.joinersReadsToHang > 0) {
        server.joinersReadsToHang -= 1;
        return Promise.withResolvers<never>().promise;
      }
      return {
        data: SEATS.map((seat) => ({ roomParticipantId: seat, userId: seat === HOST_SEAT ? HOST_ID : null })),
        error: null,
        status: 200,
      };
    default:
      throw new Error(`unexpected rpc ${name}`);
  }
}

vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn(), push: vi.fn() }) }));
vi.mock("@/rooms/application/finalize-room", async (importOriginal) => ({
  ...(await importOriginal<typeof FinalizeRoomModule>()),
  finalizeRoom: mocks.finalize,
}));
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
      groupTarget: { kind: "new", name: "Barraca da Rosalva" },
      header: {
        title: "Barraca da Rosalva",
        occurredOn: "2026-12-27",
        serviceFeeBasisPoints: 0,
        fixedFeeCents: 0,
        discountCents: 0,
      },
      items: [
        {
          description: "Moqueca de arraia",
          quantityMilliunits: 1_000,
          unitPriceCents: 25_783,
          totalPriceCents: 25_783,
          splitMode: "shared",
        },
        {
          description: "Cachaça da casa",
          quantityMilliunits: 1_000,
          unitPriceCents: 2_536,
          totalPriceCents: 2_536,
          splitMode: "shared",
        },
      ],
      participants: NAMES.map((displayName, index) => ({
        id: SEATS[index],
        displayName,
        userId: index === 0 ? HOST_ID : null,
      })),
    },
    ROOM_ID,
    ROOM_KEY,
  );
  const [moqueca, cachaca] = draft.items;
  server.view = () => ({
    role: "host",
    room: {
      id: ROOM_ID,
      revision: server.revision,
      status: server.status,
      headerCt: toPgBytea(draft.headerCt),
      summaryCt: toPgBytea(draft.summaryCt),
      selfParticipantId: HOST_SEAT,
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
      claims: [
        ...SEATS.map((participantId, index) => ({
          itemId: moqueca.id,
          participantId,
          ticks: index < 6 ? 17_143 : 17_142,
        })),
        ...(server.niltonPicked ? [{ itemId: cachaca.id, participantId: NILTON_SEAT, ticks: 120_000 }] : []),
      ],
      topic: SUBTOPIC,
    },
    groupTarget: { kind: "new" },
    participantRefs: SEATS.map((participantId) =>
      participantId === HOST_SEAT
        ? { participantId, kind: "user", id: HOST_ID }
        : { participantId, kind: "guest", id: null },
    ),
  });
}

function niltonPicksTheCachaca() {
  server.niltonPicked = true;
  server.revision += 1;
  realtime.broadcast(TOPIC, "assignment", { revision: server.revision });
}

function openRoom() {
  render(<RoomPageClient roomId={ROOM_ID} />);
}

async function roomIsLive() {
  await vi.waitFor(() => {
    expect(realtime.hears(TOPIC)).toBe(true);
    expect(screen.queryByText("Reconectando…")).toBeNull();
  }, WITHIN);
}

async function loseOneRead(cause: () => void) {
  Object.assign(server, { readsToLose: 1, reads: 0 });
  cause();
  await vi.waitFor(() => expect(server.reads).toBeGreaterThan(0), WITHIN);
  expect(server.readsLost).toBe(1);
}

async function recordTheBill() {
  const user = userEvent.setup();
  await vi.waitFor(async () => {
    await user.click(screen.getByRole("button", { name: /Registrar conta de R\$\s283,19/ }));
    expect(mocks.finalize).toHaveBeenCalled();
  }, WITHIN);
}

async function reviewIsLive() {
  await screen.findByRole("heading", { name: "Revisão" }, WITHIN);
  await vi.waitFor(() => expect(useRoomStore.getState().rooms[ROOM_ID]?.connected).toBe(true), WITHIN);
}

function expectTheWholeBill() {
  const [{ expectedRevision, payload }] = mocks.finalize.mock.calls[0];
  expect(expectedRevision).toBe(25);
  expect(payload.shares).toEqual([3_684, 6_220, 3_683, 3_683, 3_683, 3_683, 3_683]);
  expect(payload.payers).toEqual([{ participantIndex: 0, amountCents: 28_319 }]);
}

describe("a host whose read of the room was lost", () => {
  beforeEach(async () => {
    vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => undefined);
    localStorage.clear();
    resetRoomRuntime();
    mocks.finalize.mockReset().mockReturnValue(Promise.withResolvers<never>().promise);
    Object.assign(server, {
      revision: 25,
      status: "open",
      niltonPicked: false,
      offline: false,
      readsToLose: 0,
      readsLost: 0,
      joinersReadsToLose: 0,
      joinersReadsToHang: 0,
      joinersReadsLost: 0,
    });
    useAppStore.setState({
      me: {
        id: HOST_ID,
        handle: "rosalva",
        name: "Rosalva Teles",
        avatarUrl: null,
        email: "rosalva@example.com",
        isBot: false,
        onboarded: true,
        notificationPreferences: {},
      },
    });
    writeCredentials(ROOM_ID, { roomKey: toBase64Url(ROOM_KEY) });
    await seedRoom();
  });

  afterEach(cleanup);

  it("is live again after the next read shows what a guest picked", async () => {
    openRoom();
    await screen.findByText("Moqueca de arraia", {}, WITHIN);
    await roomIsLive();

    await loseOneRead(niltonPicksTheCachaca);

    expect(await screen.findByText("De Nilton", {}, WITHIN)).toBeInTheDocument();
    await roomIsLive();
  });

  it("still records the closed bill after coming back from another app", async () => {
    Object.assign(server, { status: "closed", niltonPicked: true });
    openRoom();
    await reviewIsLive();

    await loseOneRead(() => document.dispatchEvent(new Event("visibilitychange")));
    await recordTheBill();

    expectTheWholeBill();
  });

  it("still records the closed bill when the signal drops as the review opens", async () => {
    Object.assign(server, { status: "closed", niltonPicked: true, joinersReadsToLose: 1 });
    openRoom();
    await reviewIsLive();
    expect(server.joinersReadsLost).toBe(1);
    await vi.waitFor(() => expect(screen.queryByRole("alert")).toBeNull(), WITHIN);

    await recordTheBill();

    expectTheWholeBill();
  });

  it("still records the closed bill after going back to the review without signal", async () => {
    Object.assign(server, { status: "closed", niltonPicked: true });
    openRoom();
    await reviewIsLive();
    cleanup();

    server.offline = true;
    openRoom();
    await screen.findByRole("heading", { name: "Revisão" }, WITHIN);
    await vi.waitFor(() => expect(server.joinersReadsLost).toBeGreaterThan(0), WITHIN);
    server.offline = false;
    window.dispatchEvent(new Event("online"));
    await reviewIsLive();
    await recordTheBill();

    expectTheWholeBill();
  });

  it("still records the closed bill when nobody ever answers who joins the group", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    onTestFinished(async () => {
      await vi.waitFor(() => expect(pendingLeavesSettled()).toBeNull(), WITHIN);
      vi.useRealTimers();
    });
    Object.assign(server, { status: "closed", niltonPicked: true, joinersReadsToHang: 1 });
    openRoom();
    await reviewIsLive();
    expect(screen.getByRole("button", { name: "Carregando…" })).toBeDisabled();

    await act(() => vi.advanceTimersByTimeAsync(16_000));
    await recordTheBill();

    expectTheWholeBill();
  });

  it("follows the room when the signal returns after opening it again without signal", async () => {
    openRoom();
    await screen.findByText("Moqueca de arraia", {}, WITHIN);
    await roomIsLive();
    cleanup();

    server.offline = true;
    openRoom();
    expect(await screen.findByText("Reconectando…", {}, WITHIN)).toBeVisible();
    await vi.waitFor(() => expect(server.readsLost).toBeGreaterThan(0), WITHIN);
    niltonPicksTheCachaca();
    server.offline = false;
    window.dispatchEvent(new Event("online"));

    expect(await screen.findByText("De Nilton", {}, WITHIN)).toBeInTheDocument();
    await roomIsLive();
  });
});
