import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetRoomRuntime } from "@/rooms/application/reset-rooms";
import { roomLinkFragment } from "@/rooms/domain/room-fragment";
import { writeCredentials } from "@/rooms/infrastructure/room-credentials";
import { rememberRoomGuide } from "@/rooms/infrastructure/room-guide-storage";
import { sealCreateRoomDraft } from "@/rooms/infrastructure/room-write-args";
import { toBase64Url, toPgBytea } from "@/shared/kernel/bytes";
import { useAppStore } from "@/store/app-store";
import { RoomPageClient } from "./room-page-client";

const ROOM_ID = "31578282-1231-4578-8282-123157828212";
const HOST_ID = "31578282-1231-4578-8282-1231578282b1";
const HOST_SEAT = "31578282-1231-4578-8282-1231578282c1";
const IVONE_SEAT = "31578282-1231-4578-8282-1231578282c2";
const FIRST_TOKEN = `armj1_${"P".repeat(43)}`;
const NEW_TOKEN = `armj1_${"N".repeat(43)}`;
const ROOM_KEY = new Uint8Array(32).fill(82);
const NO_SIGNAL = { data: null, error: { message: "TypeError: Failed to fetch" }, status: 0 };

interface Seat {
  id: unknown;
  personCt: unknown;
  removed: boolean;
}

const server = {
  revision: 0,
  joinToken: "",
  offline: false,
  answersLost: 0,
  held: new Map<string, Promise<void>>(),
  viewerId: "",
  seats: new Map<unknown, Seat>(),
  broadcasts: new Map<string, (message: { payload: unknown }) => void>(),
  ivone: "",
  view: (seatId: unknown): unknown => seatId,
};

function accept(seatId: unknown) {
  return { data: server.view(seatId), error: null, status: 200 };
}

function refuse(message: string) {
  return { data: null, error: { message }, status: 400 };
}

async function answer(name: string, args: Record<string, unknown>) {
  if (server.offline) return NO_SIGNAL;
  const stored = handle(name, args);
  await server.held.get(name);
  if (server.answersLost === 0) return stored;
  server.answersLost -= 1;
  return NO_SIGNAL;
}

function handle(name: string, args: Record<string, unknown>) {
  const seat = server.seats.get(args.p_member_token);
  switch (name) {
    case "join_assignment_room":
      if (seat) return seat.removed ? refuse("invalid_token") : accept(seat.id);
      if (args.p_join_token !== server.joinToken) return refuse("invalid_token");
      server.seats.set(args.p_member_token, { id: args.p_participant_id, personCt: args.p_person_ct, removed: false });
      server.revision += 1;
      return accept(args.p_participant_id);
    case "get_assignment_room":
      if (!args.p_member_token) return server.viewerId === HOST_ID ? accept(HOST_SEAT) : refuse("unauthenticated");
      return seat && !seat.removed ? accept(seat.id) : refuse("invalid_token");
    case "refresh_assignment_room_member":
      return seat && !seat.removed ? accept(seat.id) : refuse("invalid_token");
    default:
      throw new Error(`unexpected rpc ${name}`);
  }
}

function openChannel() {
  const channel = {
    on: (_kind: string, { event }: { event: string }, listener: (message: { payload: unknown }) => void) => {
      server.broadcasts.set(event, listener);
      return channel;
    },
    subscribe: (report: (status: string) => void) => {
      queueMicrotask(() => report("SUBSCRIBED"));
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
      getSession: () =>
        Promise.resolve({
          data: { session: server.viewerId ? { user: { id: server.viewerId } } : null },
          error: null,
        }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
    },
  }),
}));

async function seedRoom() {
  const draft = await sealCreateRoomDraft(
    {
      groupTarget: { kind: "new", name: "Boteco do Genivaldo" },
      header: {
        title: "Boteco do Genivaldo",
        occurredOn: "2026-12-27",
        serviceFeeBasisPoints: 1_000,
        fixedFeeCents: 0,
        discountCents: 0,
      },
      items: [
        {
          description: "Pastel de queijo",
          quantityMilliunits: 1_000,
          unitPriceCents: 3_157,
          totalPriceCents: 3_157,
          splitMode: "shared",
        },
        {
          description: "Moqueca",
          quantityMilliunits: 1_000,
          unitPriceCents: 8_282,
          totalPriceCents: 8_282,
          splitMode: "shared",
        },
      ],
      participants: [
        { id: HOST_SEAT, displayName: "Genivaldo Reis", userId: HOST_ID },
        { id: IVONE_SEAT, displayName: "Ivone", userId: null },
      ],
    },
    ROOM_ID,
    ROOM_KEY,
  );
  server.ivone = toPgBytea(draft.people[1].ct);
  server.view = (seatId) => {
    const people: Seat[] = [
      { id: HOST_SEAT, personCt: toPgBytea(draft.people[0].ct), removed: false },
      ...server.seats.values(),
    ];
    const room = {
      id: ROOM_ID,
      revision: server.revision,
      status: "open",
      headerCt: toPgBytea(draft.headerCt),
      summaryCt: toPgBytea(draft.summaryCt),
      selfParticipantId: seatId,
      items: draft.items.map(({ id, ct }, ordinal) => ({
        id,
        ordinal,
        revision: 1,
        quantityMilliunits: 1_000,
        ct: toPgBytea(ct),
        splitMode: "shared",
      })),
      participants: people.map(({ id, personCt, removed }, ordinal) => ({
        id,
        ordinal,
        isGuest: id !== HOST_SEAT,
        removed,
        erased: false,
        done: false,
        personCt,
      })),
      claims: people
        .filter(({ id, removed }) => id === IVONE_SEAT && !removed)
        .map(({ id }) => ({ itemId: draft.items[1].id, participantId: id, ticks: 120_000 })),
      topic: `assignment:${ROOM_ID}:one`,
    };
    if (seatId !== HOST_SEAT) return { role: "participant", room };
    return {
      role: "host",
      room,
      groupTarget: { kind: "new" },
      participantRefs: people.map(({ id }) =>
        id === HOST_SEAT
          ? { participantId: id, kind: "user", id: HOST_ID }
          : { participantId: id, kind: "guest", id: null },
      ),
    };
  };
}

function linkWith(joinToken: string): string {
  return `/room/${ROOM_ID}#${roomLinkFragment(joinToken, ROOM_KEY)}`;
}

function openAddress(address: string): UserEvent {
  window.history.replaceState(null, "", address);
  render(<RoomPageClient roomId={ROOM_ID} />);
  return userEvent.setup();
}

async function tapLinkInAnotherApp(joinToken: string) {
  const arrived = Promise.withResolvers<Event>();
  window.addEventListener("hashchange", arrived.resolve, { once: true });
  await act(async () => {
    window.location.replace(linkWith(joinToken));
    await arrived.promise;
  });
}

async function joinAs(user: UserEvent, name: string) {
  const field = await screen.findByRole("textbox", { name: "Seu nome" });
  await user.clear(field);
  await user.type(field, name);
  await user.click(screen.getByRole("button", { name: "Entrar na sala" }));
}

async function roomIsLive() {
  expect(await screen.findByRole("button", { name: "Marcar Pastel de queijo" })).toBeVisible();
  await vi.waitFor(() => expect(screen.queryByText("Reconectando…")).toBeNull());
}

function removeEveryGuest() {
  for (const seat of server.seats.values()) seat.removed = true;
  server.joinToken = NEW_TOKEN;
  server.revision += 1;
}

function holdAnswers(name: string): () => void {
  const signal = Promise.withResolvers<void>();
  server.held.set(name, signal.promise);
  return () => {
    server.held.delete(name);
    signal.resolve();
  };
}

function openAsHost(): UserEvent {
  server.viewerId = HOST_ID;
  useAppStore.setState({
    me: {
      id: HOST_ID,
      handle: "genivaldo",
      name: "Genivaldo Reis",
      avatarUrl: null,
      email: "genivaldo@example.com",
      isBot: false,
      onboarded: true,
      notificationPreferences: {},
    },
  });
  writeCredentials(ROOM_ID, { roomKey: toBase64Url(ROOM_KEY) });
  return openAddress(`/room/${ROOM_ID}`);
}

async function theBoardFollowsTheRoom() {
  await roomIsLive();
  server.seats.set(`armm1_${"I".repeat(43)}`, { id: IVONE_SEAT, personCt: server.ivone, removed: false });
  server.revision += 1;
  act(() => server.broadcasts.get("assignment")?.({ payload: { revision: server.revision } }));
  expect(await screen.findByText("De Ivone")).toBeInTheDocument();
}

async function seeTheRemoval() {
  removeEveryGuest();
  act(() => server.broadcasts.get("access_changed")?.({ payload: {} }));
  expect(await screen.findByText("Seu acesso foi removido. Peça um link novo a quem criou a sala.")).toBeVisible();
}

describe("a new link to the room already on screen", () => {
  beforeEach(async () => {
    vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => undefined);
    localStorage.clear();
    rememberRoomGuide("host");
    resetRoomRuntime();
    useAppStore.setState({ me: null });
    Object.assign(server, {
      revision: 3,
      joinToken: FIRST_TOKEN,
      offline: false,
      answersLost: 0,
      held: new Map(),
      viewerId: "",
      seats: new Map(),
      broadcasts: new Map(),
    });
    await seedRoom();
  });

  it("lets a guest in after the first link was refused", async () => {
    server.joinToken = NEW_TOKEN;
    const user = openAddress(linkWith(FIRST_TOKEN));
    await joinAs(user, "Zulmira");
    expect(await screen.findByRole("heading", { name: "Esse convite não vale mais" })).toBeVisible();

    await tapLinkInAnotherApp(NEW_TOKEN);

    await joinAs(user, "Zulmira");
    await roomIsLive();
    expect(server.seats.size).toBe(1);
    expect(window.location.hash).toBe("");
  });

  it("joins with the new link when the form for the old one is still open", async () => {
    const user = openAddress(linkWith(FIRST_TOKEN));
    await user.type(await screen.findByRole("textbox", { name: "Seu nome" }), "Dalva");
    server.joinToken = NEW_TOKEN;

    await tapLinkInAnotherApp(NEW_TOKEN);

    expect(screen.getByRole("textbox", { name: "Seu nome" })).toHaveValue("Dalva");
    await user.click(screen.getByRole("button", { name: "Entrar na sala" }));
    await roomIsLive();
  });

  it("lets a removed guest back in", async () => {
    const user = openAddress(linkWith(FIRST_TOKEN));
    await joinAs(user, "Zulmira");
    await roomIsLive();
    await seeTheRemoval();

    await tapLinkInAnotherApp(NEW_TOKEN);

    expect(await screen.findByRole("textbox", { name: "Seu nome" })).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
    await joinAs(user, "Zulmira");
    await roomIsLive();
    expect([...server.seats.values()].map(({ removed }) => removed)).toEqual([true, false]);
  });

  it("asks a guest removed while the app slept to join, not for yet another link", async () => {
    const user = openAddress(linkWith(FIRST_TOKEN));
    await joinAs(user, "Zulmira");
    await roomIsLive();
    removeEveryGuest();

    await tapLinkInAnotherApp(NEW_TOKEN);

    await joinAs(user, "Zulmira");
    await roomIsLive();
    expect(screen.queryByText(/Seu acesso foi removido/)).toBeNull();
  });

  it("joins with the new link when the try with the old one was lost", async () => {
    const user = openAddress(linkWith(FIRST_TOKEN));
    server.offline = true;
    await joinAs(user, "Dalva");
    expect(await screen.findByRole("alert")).toBeVisible();
    server.joinToken = NEW_TOKEN;

    await tapLinkInAnotherApp(NEW_TOKEN);
    server.offline = false;

    await joinAs(user, "Dalva");
    await roomIsLive();
    expect(server.seats.size).toBe(1);
  });

  it.each([
    ["the same link", FIRST_TOKEN],
    ["a new link", NEW_TOKEN],
  ])("opens the seat a lost try really took from %s, and still says so when it is taken away", async (_link, token) => {
    const user = openAddress(linkWith(FIRST_TOKEN));
    server.answersLost = 2;
    await joinAs(user, "Dalva");
    expect(await screen.findByRole("alert")).toBeVisible();
    server.joinToken = token;

    await tapLinkInAnotherApp(token);

    await roomIsLive();
    expect(server.seats.size).toBe(1);
    await seeTheRemoval();
  });

  it("keeps a guest in their seat when they tap the link again", async () => {
    const user = openAddress(linkWith(FIRST_TOKEN));
    await joinAs(user, "Zulmira");
    await roomIsLive();

    await tapLinkInAnotherApp(FIRST_TOKEN);

    expect(window.location.hash).toBe("");
    expect(server.seats.size).toBe(1);
    await theBoardFollowsTheRoom();
    await seeTheRemoval();
  });

  it("opens the form for the new link when the old one is refused after the tap", async () => {
    const user = openAddress(linkWith(FIRST_TOKEN));
    server.joinToken = NEW_TOKEN;
    const release = holdAnswers("join_assignment_room");
    await joinAs(user, "Zulmira");

    await tapLinkInAnotherApp(NEW_TOKEN);
    await act(async () => release());

    await vi.waitFor(() => expect(screen.getByRole("button", { name: "Entrar na sala" })).toBeEnabled());
    expect(screen.queryByRole("alert")).toBeNull();
    await joinAs(user, "Zulmira");
    await roomIsLive();
    expect(server.seats.size).toBe(1);
  });

  it("keeps the one seat when the link is tapped again before the join is answered", async () => {
    const user = openAddress(linkWith(FIRST_TOKEN));
    const release = holdAnswers("join_assignment_room");
    await joinAs(user, "Zulmira");

    await tapLinkInAnotherApp(FIRST_TOKEN);
    await act(async () => release());

    await theBoardFollowsTheRoom();
    expect([...server.seats.values()].map(({ id }) => id === IVONE_SEAT)).toEqual([false, true]);
    expect(window.location.hash).toBe("");
  });

  it("keeps the host in charge when they tap their own link", async () => {
    openAsHost();
    await roomIsLive();

    await tapLinkInAnotherApp(FIRST_TOKEN);

    await theBoardFollowsTheRoom();
    expect(screen.getByRole("button", { name: "Convidar" })).toBeVisible();
    expect(window.location.hash).toBe("");
  });

  it("connects the host who comes back to the room through their own link", async () => {
    openAsHost();
    await roomIsLive();
    cleanup();

    openAddress(linkWith(FIRST_TOKEN));

    await theBoardFollowsTheRoom();
    expect(screen.getByRole("button", { name: "Convidar" })).toBeVisible();
  });

  it("connects the host who taps their own link while the room is still loading", async () => {
    const release = holdAnswers("get_assignment_room");
    openAsHost();

    await tapLinkInAnotherApp(FIRST_TOKEN);
    await act(async () => release());

    await theBoardFollowsTheRoom();
    expect(screen.getByRole("button", { name: "Convidar" })).toBeVisible();

    cleanup();
    resetRoomRuntime();
    openAddress(`/room/${ROOM_ID}`);
    await roomIsLive();
    expect(screen.getByRole("button", { name: "Convidar" })).toBeVisible();
  });
});
