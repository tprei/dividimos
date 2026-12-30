import { cleanup, render, screen } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadRoomAsMember } from "@/rooms/application/load-room";
import { resetRoomRuntime } from "@/rooms/application/reset-rooms";
import { useRoomStore } from "@/rooms/application/room-store";
import { roomLinkFragment } from "@/rooms/domain/room-fragment";
import { getRoomMemberToken, writeCredentials } from "@/rooms/infrastructure/room-credentials";
import { sealCreateRoomDraft } from "@/rooms/infrastructure/room-write-args";
import { toBase64Url, toPgBytea } from "@/shared/kernel/bytes";
import { useAppStore } from "@/store/app-store";
import { RoomPageClient } from "./room-page-client";

const ROOM_ID = "3c9d1b52-7e40-4b1f-8a66-1593832593aa";
const HOST_ID = "3c9d1b52-7e40-4b1f-8a66-1593832593b1";
const HOST_SEAT = "3c9d1b52-7e40-4b1f-8a66-1593832593c1";
const UBIRAJARA_SEAT = "3c9d1b52-7e40-4b1f-8a66-1593832593c2";
const JOIN_TOKEN = `armj1_${"L".repeat(43)}`;
const OLDER_SEAT_TOKEN = `armm1_${"Z".repeat(43)}`;
const GUEST_SEAT_TOKEN = `armm1_${"G".repeat(43)}`;
const ROOM_KEY = new Uint8Array(32).fill(59);
const OWN_LINK = `/room/${ROOM_ID}#${roomLinkFragment(JOIN_TOKEN, ROOM_KEY)}`;
const NO_SIGNAL = { data: null, error: { message: "TypeError: Failed to fetch" }, status: 0 };

type Role = "host" | "participant";

const noView: (role: Role) => unknown = () => null;

const server = {
  revision: 0,
  status: "open",
  seatToken: "",
  linkWorks: true,
  joinAnswersLost: 0,
  refreshesLost: 0,
  readsLost: 0,
  held: Promise.resolve(),
  live: false,
  readsWhileLive: 0,
  view: noView,
};

function accept(role: Role) {
  return { data: server.view(role), error: null, status: 200 };
}

function refuse(message: string) {
  return { data: null, error: { message }, status: 400 };
}

async function answer(name: string, args: Record<string, unknown>) {
  switch (name) {
    case "join_assignment_room":
      if (args.p_join_token !== JOIN_TOKEN || !server.linkWorks) return refuse("invalid_token");
      server.seatToken = String(args.p_member_token);
      if (server.joinAnswersLost === 0) return accept("host");
      server.joinAnswersLost -= 1;
      return NO_SIGNAL;
    case "refresh_assignment_room_member":
      if (server.refreshesLost > 0) {
        server.refreshesLost -= 1;
        return NO_SIGNAL;
      }
      await server.held;
      return args.p_member_token === server.seatToken ? accept("host") : refuse("invalid_token");
    case "get_assignment_room":
      if (server.readsLost > 0) {
        server.readsLost -= 1;
        return NO_SIGNAL;
      }
      if (server.live) server.readsWhileLive += 1;
      if (!args.p_member_token) return accept("host");
      return args.p_member_token === server.seatToken ? accept("participant") : refuse("invalid_token");
    case "close_assignment_room":
      if (args.p_expected_revision !== server.revision) return refuse("stale_version");
      server.status = "closed";
      server.linkWorks = false;
      server.revision += 1;
      return accept("host");
    case "get_room_finalization_participants":
      return {
        data: [
          { roomParticipantId: HOST_SEAT, userId: HOST_ID },
          { roomParticipantId: UBIRAJARA_SEAT, userId: null },
        ],
        error: null,
        status: 200,
      };
    default:
      throw new Error(`unexpected rpc ${name}`);
  }
}

function openChannel() {
  const channel = {
    on: () => channel,
    subscribe: (report: (status: string) => void) => {
      queueMicrotask(() => {
        server.live = true;
        report("SUBSCRIBED");
      });
      return channel;
    },
  };
  return channel;
}

vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn(), push: vi.fn() }) }));
vi.mock("@supabase/ssr", () => ({
  createBrowserClient: () => ({
    rpc: answer,
    channel: openChannel,
    removeChannel: () => Promise.resolve("ok"),
    realtime: { isDisconnecting: () => false },
    auth: {
      getSession: () => Promise.resolve({ data: { session: { user: { id: HOST_ID } } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
    },
  }),
}));

async function seedRoom() {
  const draft = await sealCreateRoomDraft(
    {
      groupTarget: { kind: "new", name: "Cantina da Zefa" },
      header: {
        title: "Cantina da Zefa",
        occurredOn: "2026-12-26",
        serviceFeeBasisPoints: 0,
        fixedFeeCents: 0,
        discountCents: 0,
      },
      items: [
        {
          description: "Bolinho de bacalhau",
          quantityMilliunits: 1_000,
          unitPriceCents: 6_675,
          totalPriceCents: 6_675,
          splitMode: "shared",
        },
        {
          description: "Suco de caju",
          quantityMilliunits: 1_000,
          unitPriceCents: 1_280,
          totalPriceCents: 1_280,
          splitMode: "shared",
        },
      ],
      participants: [
        { id: HOST_SEAT, displayName: "Iracema Duarte", userId: HOST_ID },
        { id: UBIRAJARA_SEAT, displayName: "Ubirajara", userId: null },
      ],
    },
    ROOM_ID,
    ROOM_KEY,
  );
  const [bolinho, suco] = draft.items;
  server.view = (role) => {
    const room = {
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
        { itemId: bolinho.id, participantId: HOST_SEAT, ticks: 120_000 },
        { itemId: suco.id, participantId: UBIRAJARA_SEAT, ticks: 120_000 },
      ],
      topic: `assignment:${ROOM_ID}:one`,
    };
    if (role === "participant") return { role, room };
    return {
      role,
      room,
      groupTarget: { kind: "new" },
      participantRefs: [
        { participantId: HOST_SEAT, kind: "user", id: HOST_ID },
        { participantId: UBIRAJARA_SEAT, kind: "guest", id: null },
      ],
    };
  };
}

async function roomIsLive() {
  await vi.waitFor(() => {
    expect(server.readsWhileLive).toBeGreaterThan(0);
    expect(useRoomStore.getState().rooms[ROOM_ID]?.status).toBe("ready");
  });
}

function openAddress(address: string): UserEvent {
  cleanup();
  resetRoomRuntime();
  Object.assign(server, { live: false, readsWhileLive: 0 });
  window.history.replaceState(null, "", address);
  render(<RoomPageClient roomId={ROOM_ID} />);
  return userEvent.setup();
}

async function joinWithOwnLink() {
  const user = openAddress(OWN_LINK);
  await user.click(await screen.findByRole("button", { name: "Entrar na sala" }));
  return user;
}

async function closeTheBill(user: UserEvent) {
  await user.click(screen.getByRole("button", { name: "Fechar conta" }));
  await screen.findByRole("heading", { name: "Revisão" });
  expect(await screen.findByRole("button", { name: /Registrar conta de R\$\s79,55/ })).toBeVisible();
  expect(server.status).toBe("closed");
}

describe("the host opening their own room link on another device", () => {
  beforeEach(async () => {
    vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => undefined);
    localStorage.clear();
    localStorage.setItem("dividimos_room_guide_seen", "host");
    useAppStore.setState({
      me: {
        id: HOST_ID,
        handle: "iracema",
        name: "Iracema Duarte",
        avatarUrl: null,
        email: "iracema@example.com",
        isBot: false,
        onboarded: true,
        notificationPreferences: {},
      },
    });
    Object.assign(server, {
      revision: 5,
      status: "open",
      seatToken: "",
      linkWorks: true,
      joinAnswersLost: 0,
      refreshesLost: 0,
      readsLost: 0,
      held: Promise.resolve(),
    });
    await seedRoom();
  });

  it("still closes the bill after joining", async () => {
    const user = await joinWithOwnLink();
    await roomIsLive();

    expect(screen.getByRole("button", { name: "Ubirajara" })).toBeVisible();
    await closeTheBill(user);
  });

  it("still closes the bill after reloading the room", async () => {
    await joinWithOwnLink();
    await roomIsLive();

    const user = openAddress(`/room/${ROOM_ID}`);
    await roomIsLive();

    await closeTheBill(user);
  });

  it("still closes the bill when only the answer of the join was lost", async () => {
    server.joinAnswersLost = 1;

    const user = await joinWithOwnLink();
    await roomIsLive();

    await closeTheBill(user);
  });

  it.each([0, 1])("gets the room back on a device that kept their seat, with %i lost refreshes", async (lost) => {
    server.seatToken = OLDER_SEAT_TOKEN;
    server.refreshesLost = lost;
    writeCredentials(ROOM_ID, { memberToken: OLDER_SEAT_TOKEN, roomKey: toBase64Url(ROOM_KEY) });

    const user = openAddress(`/room/${ROOM_ID}`);
    await roomIsLive();

    await closeTheBill(user);
  });

  it("goes back to the review from the same link after the bill was closed", async () => {
    const user = await joinWithOwnLink();
    await roomIsLive();
    await closeTheBill(user);

    await joinWithOwnLink();

    expect(await screen.findByRole("heading", { name: "Revisão" })).toBeVisible();
  });

  it("opens the room from an old link, and from the app afterwards", async () => {
    server.linkWorks = false;

    await joinWithOwnLink();
    expect(await screen.findByRole("button", { name: "Fechar conta" })).toBeVisible();

    const user = openAddress(`/room/${ROOM_ID}`);
    await roomIsLive();
    await closeTheBill(user);
  });

  it("lets the host tap again when the signal drops right after an old link is refused", async () => {
    server.linkWorks = false;
    server.readsLost = 1;

    const user = await joinWithOwnLink();
    expect(await screen.findByText("Não deu para falar com o servidor. Tente de novo.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Entrar na sala" }));

    expect(await screen.findByRole("button", { name: "Fechar conta" })).toBeVisible();
  });

  it("keeps the seat a guest took in another tab while the host's answer was on its way", async () => {
    const signal = Promise.withResolvers<void>();
    server.held = signal.promise;
    server.seatToken = OLDER_SEAT_TOKEN;
    writeCredentials(ROOM_ID, { memberToken: OLDER_SEAT_TOKEN, roomKey: toBase64Url(ROOM_KEY) });
    const answered = loadRoomAsMember(ROOM_ID);

    writeCredentials(ROOM_ID, { memberToken: GUEST_SEAT_TOKEN, roomKey: toBase64Url(ROOM_KEY) });
    signal.resolve();

    expect((await answered).role).toBe("host");
    expect(getRoomMemberToken(ROOM_ID)).toBe(GUEST_SEAT_TOKEN);
  });
});
