import { render, screen, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetRoomRuntime } from "@/rooms/application/reset-rooms";
import { parseRoomLinkFragment } from "@/rooms/domain/room-fragment";
import { writeCredentials } from "@/rooms/infrastructure/room-credentials";
import { sealCreateRoomDraft } from "@/rooms/infrastructure/room-write-args";
import { toBase64Url, toPgBytea } from "@/shared/kernel/bytes";
import { useAppStore } from "@/store/app-store";
import { RoomPageClient } from "./room-page-client";

const ROOM_ID = "5a2f7a1e-1c0b-4d7b-9a53-2737428790aa";
const HOST_ID = "5a2f7a1e-1c0b-4d7b-9a53-2737428790b1";
const HOST_SEAT = "5a2f7a1e-1c0b-4d7b-9a53-2737428790c1";
const OTAVIO_SEAT = "5a2f7a1e-1c0b-4d7b-9a53-2737428790c2";
const NEIDE_SEAT = "5a2f7a1e-1c0b-4d7b-9a53-2737428790c3";
const FIRST_TOKEN = `armj1_${"T".repeat(43)}`;
const ROOM_KEY = new Uint8Array(32).fill(27);
const NO_SIGNAL = { data: null, error: { message: "TypeError: Failed to fetch" }, status: 0 };

type Fate = "request_lost" | "answer_lost" | "request_late";

const server = {
  revision: 0,
  joinToken: "",
  joinRevision: 1,
  late: new Array<Record<string, unknown>>(),
  removed: new Set<unknown>(),
  fates: new Array<Fate>(),
  held: Promise.resolve(),
  readsLost: 0,
  view: (): unknown => null,
};

/** What the two functions that replace the code do with a request, whenever it gets there. */
function storeToken(args: Record<string, unknown>) {
  const isStale =
    "p_expected_revision" in args
      ? args.p_expected_revision !== server.revision
      : args.p_join_token !== server.joinToken && Number(args.p_known_revision) < server.joinRevision;
  if (isStale) return { data: null, error: { message: "stale_version" }, status: 400 };
  if ("p_participant_id" in args) server.removed.add(args.p_participant_id);
  if (args.p_join_token !== server.joinToken) {
    server.joinToken = String(args.p_join_token);
    server.revision += 1;
    server.joinRevision = server.revision;
  }
  return { data: server.view(), error: null, status: 200 };
}

async function replaceToken(args: Record<string, unknown>) {
  const fate = server.fates.shift();
  await server.held;
  if (fate === "request_late") server.late.push(args);
  if (fate === "request_late" || fate === "request_lost") return NO_SIGNAL;
  const stored = storeToken(args);
  return fate === "answer_lost" ? NO_SIGNAL : stored;
}

async function answer(name: string, args: Record<string, unknown>) {
  switch (name) {
    case "get_assignment_room":
      if (server.readsLost === 0) return { data: server.view(), error: null, status: 200 };
      server.readsLost -= 1;
      return NO_SIGNAL;
    case "remove_assignment_room_participant":
    case "rotate_assignment_room_join":
      return replaceToken(args);
    case "set_assignment_room_number":
      return { data: { lifetimeSeconds: 300 }, error: null, status: 200 };
    default:
      throw new Error(`unexpected rpc ${name}`);
  }
}

function openChannel() {
  const channel = {
    on: () => channel,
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
      getSession: () => Promise.resolve({ data: { session: { user: { id: HOST_ID } } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
    },
  }),
}));

async function seedRoom() {
  const draft = await sealCreateRoomDraft(
    {
      groupTarget: { kind: "new", name: "Boteco do Tonho" },
      header: {
        title: "Boteco do Tonho",
        occurredOn: "2026-12-26",
        serviceFeeBasisPoints: 1_000,
        fixedFeeCents: 0,
        discountCents: 0,
      },
      items: [
        {
          description: "Caldinho de feijão",
          quantityMilliunits: 1_000,
          unitPriceCents: 2_390,
          totalPriceCents: 2_390,
          splitMode: "shared",
        },
      ],
      participants: [
        { id: HOST_SEAT, displayName: "Jussara Prado", userId: HOST_ID },
        { id: OTAVIO_SEAT, displayName: "Otávio", userId: null },
        { id: NEIDE_SEAT, displayName: "Neide", userId: null },
      ],
    },
    ROOM_ID,
    ROOM_KEY,
  );
  const [line] = draft.items;
  server.view = () => ({
    role: "host",
    room: {
      id: ROOM_ID,
      revision: server.revision,
      status: "open",
      headerCt: toPgBytea(draft.headerCt),
      summaryCt: toPgBytea(draft.summaryCt),
      selfParticipantId: HOST_SEAT,
      items: [
        {
          id: line.id,
          ordinal: 0,
          revision: 0,
          quantityMilliunits: 1_000,
          ct: toPgBytea(line.ct),
          splitMode: "shared",
        },
      ],
      participants: draft.people.map(({ id, ct }, ordinal) => ({
        id,
        ordinal,
        isGuest: id !== HOST_SEAT,
        removed: server.removed.has(id),
        erased: false,
        done: false,
        personCt: toPgBytea(ct),
      })),
      claims: [],
      topic: `assignment:${ROOM_ID}:${server.removed.size}`,
    },
    groupTarget: { kind: "new" },
    participantRefs: [
      { participantId: HOST_SEAT, kind: "user", id: HOST_ID },
      { participantId: OTAVIO_SEAT, kind: "guest", id: null },
      { participantId: NEIDE_SEAT, kind: "guest", id: null },
    ],
  });
}

async function openRoom(): Promise<UserEvent> {
  render(<RoomPageClient roomId={ROOM_ID} />);
  await screen.findByRole("button", { name: "Otávio" });
  await vi.waitFor(() => expect(screen.queryByText("Reconectando…")).toBeNull());
  return userEvent.setup();
}

async function takeOut(user: UserEvent, name: string) {
  await user.click(await screen.findByRole("button", { name: `${name}, R$ 0,00 mais opções` }));
  await user.click(await screen.findByRole("button", { name: "Tirar da sala" }));
  const question = await screen.findByRole("alertdialog", { name: `Tirar ${name} da sala?` });
  await user.click(within(question).getByRole("button", { name: "Tirar" }));
}

async function openInvite(user: UserEvent) {
  await user.click(screen.getByRole("button", { name: "Convidar" }));
  return within(await screen.findByRole("dialog", { name: "Chamar pra sala" }));
}

async function sharedToken(user: UserEvent): Promise<string> {
  await vi.waitFor(() => expect(screen.getByRole("button", { name: "Copiar link" })).toBeEnabled());
  await user.click(screen.getByRole("button", { name: "Copiar link" }));
  await screen.findByRole("button", { name: "Link copiado" });
  const url = new URL(await navigator.clipboard.readText());
  expect(url.pathname).toBe(`/room/${ROOM_ID}`);
  const { joinToken, roomKey } = parseRoomLinkFragment(url.hash.slice(1));
  expect(roomKey).toEqual(ROOM_KEY);
  return joinToken;
}

async function askForNewLink(user: UserEvent) {
  await user.click(await screen.findByRole("button", { name: "Novo link" }));
  const question = await screen.findByRole("alertdialog", { name: "Trocar o link?" });
  await user.click(within(question).getByRole("button", { name: "Trocar link" }));
}

describe("the room invite on a bad signal", () => {
  beforeEach(async () => {
    vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => undefined);
    localStorage.clear();
    localStorage.setItem("dividimos_room_guide_seen", "host");
    resetRoomRuntime();
    useAppStore.setState({
      me: {
        id: HOST_ID,
        handle: "jussara",
        name: "Jussara Prado",
        avatarUrl: null,
        email: "jussara@example.com",
        isBot: false,
        onboarded: true,
        notificationPreferences: {},
      },
    });
    Object.assign(server, {
      revision: 7,
      joinToken: FIRST_TOKEN,
      joinRevision: 1,
      late: [],
      removed: new Set(),
      fates: [],
      held: Promise.resolve(),
      readsLost: 0,
    });
    writeCredentials(ROOM_ID, { joinToken: FIRST_TOKEN, roomKey: toBase64Url(ROOM_KEY) });
    await seedRoom();
  });

  it("takes the person out and shares a link that works when the first request is lost", async () => {
    const user = await openRoom();
    server.fates = ["request_lost"];

    await takeOut(user, "Otávio");

    await vi.waitFor(() => expect(screen.queryByRole("button", { name: /Otávio/ })).toBeNull());
    expect([...server.removed]).toEqual([OTAVIO_SEAT]);
    await openInvite(user);
    const token = await sharedToken(user);
    expect(token).toBe(server.joinToken);
    expect(token).not.toBe(FIRST_TOKEN);
  });

  it("shares the new link when only the answer of the removal is lost", async () => {
    const user = await openRoom();
    server.fates = ["answer_lost"];

    await takeOut(user, "Otávio");

    await vi.waitFor(() => expect(screen.queryByRole("button", { name: /Otávio/ })).toBeNull());
    expect(screen.queryByRole("alert")).toBeNull();
    await openInvite(user);
    const token = await sharedToken(user);
    expect(token).toBe(server.joinToken);
    expect(token).not.toBe(FIRST_TOKEN);
  });

  it("says the person is still in the room and never shares a link the server may not have", async () => {
    const user = await openRoom();
    server.fates = ["request_lost", "request_lost"];

    await takeOut(user, "Otávio");

    expect(await screen.findByRole("alert")).toHaveTextContent("Não deu para falar com o servidor. Tente de novo.");
    expect(server.removed.size).toBe(0);
    const invite = await openInvite(user);
    expect(invite.queryByRole("button", { name: "Copiar link" })).toBeNull();
    await user.click(await invite.findByRole("button", { name: "Gerar link" }));
    expect(await sharedToken(user)).toBe(server.joinToken);
  });

  it("offers to make a link when nobody can tell if the removal was stored", async () => {
    const user = await openRoom();
    server.fates = ["answer_lost"];
    server.readsLost = 2;

    await takeOut(user, "Otávio");

    await screen.findByRole("alert");
    const invite = await openInvite(user);
    expect(invite.queryByRole("button", { name: "Copiar link" })).toBeNull();
    await user.click(await invite.findByRole("button", { name: "Gerar link" }));
    expect(await sharedToken(user)).toBe(server.joinToken);
  });

  it("keeps the current link when someone else changed the room before the removal arrived", async () => {
    const user = await openRoom();
    server.fates = ["request_lost"];
    server.revision += 1;

    await takeOut(user, "Otávio");

    await screen.findByRole("alert");
    expect(server.removed.size).toBe(0);
    await openInvite(user);
    expect(await sharedToken(user)).toBe(FIRST_TOKEN);
    expect(server.joinToken).toBe(FIRST_TOKEN);
  });

  it("shares the link the server has after a removal made while a new link was on its way", async () => {
    const user = await openRoom();
    const signal = Promise.withResolvers<void>();
    server.held = signal.promise;
    server.fates = ["request_lost"];

    const invite = await openInvite(user);
    await askForNewLink(user);
    await user.click(invite.getByRole("button", { name: "Fechar diálogo" }));
    server.held = Promise.resolve();
    await takeOut(user, "Otávio");
    signal.resolve();

    await vi.waitFor(() => expect(screen.queryByRole("button", { name: /Otávio/ })).toBeNull());
    await openInvite(user);
    const token = await sharedToken(user);
    expect(token).toBe(server.joinToken);
    expect([...server.removed]).toEqual([OTAVIO_SEAT]);
  });

  it("takes two people out one after the other, even when the first request is lost", async () => {
    const user = await openRoom();
    const signal = Promise.withResolvers<void>();
    server.held = signal.promise;
    server.fates = ["request_lost"];

    await takeOut(user, "Otávio");
    server.held = Promise.resolve();
    await takeOut(user, "Neide");
    signal.resolve();

    await vi.waitFor(() => expect(screen.queryByRole("button", { name: /Otávio|Neide/ })).toBeNull());
    expect([...server.removed]).toEqual([OTAVIO_SEAT, NEIDE_SEAT]);
    expect(screen.queryByRole("alert")).toBeNull();
    await openInvite(user);
    expect(await sharedToken(user)).toBe(server.joinToken);
  });

  it("asks for the same new link again when the first request is lost", async () => {
    const user = await openRoom();
    server.fates = ["request_lost"];

    await openInvite(user);
    await askForNewLink(user);

    const token = await sharedToken(user);
    expect(token).toBe(server.joinToken);
    expect(token).not.toBe(FIRST_TOKEN);
  });

  it("keeps the link on screen working when the request for an older one arrives late", async () => {
    const user = await openRoom();
    server.fates = ["request_late"];

    await openInvite(user);
    await askForNewLink(user);
    const first = await sharedToken(user);
    await askForNewLink(user);
    await vi.waitFor(() => expect(server.joinToken).not.toBe(first));
    const second = server.joinToken;
    server.late.forEach(storeToken);

    expect(server.late).toHaveLength(1);
    expect(server.joinToken).toBe(second);
    expect(await sharedToken(user)).toBe(second);
  });

  it("makes the link the person asked for when an unanswered one got there first", async () => {
    const user = await openRoom();
    server.fates = ["request_late", "request_late"];

    const invite = await openInvite(user);
    await askForNewLink(user);
    await invite.findByRole("button", { name: "Gerar link" });
    storeToken(server.late[0]);
    const unanswered = server.joinToken;
    await user.click(invite.getByRole("button", { name: "Gerar link" }));

    const token = await sharedToken(user);
    expect(token).not.toBe(unanswered);
    expect(token).toBe(server.joinToken);
    expect(invite.queryByRole("alert")).toBeNull();
  });

  it.each<Fate>(["request_lost", "answer_lost"])(
    "offers to make a link when the new one was never confirmed (%s)",
    async (fate) => {
      const user = await openRoom();
      server.fates = [fate, fate];

      const invite = await openInvite(user);
      await askForNewLink(user);

      const create = await invite.findByRole("button", { name: "Gerar link" });
      expect(invite.getByRole("alert")).toHaveTextContent("Não deu para falar com o servidor. Tente de novo.");
      expect(invite.queryByRole("button", { name: "Copiar link" })).toBeNull();
      await user.click(create);
      expect(await sharedToken(user)).toBe(server.joinToken);
    },
  );
});
