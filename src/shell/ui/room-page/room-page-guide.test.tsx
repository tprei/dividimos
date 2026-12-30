import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useRoomStore } from "@/rooms/application/room-store";
import { resetRoomEdits } from "@/rooms/application/save-item-edits";
import type { RoomClaim, RoomParticipant, RoomView } from "@/rooms/domain/room";
import { stubWebAnimations } from "@/test/web-animations";
import { RoomPageClient } from "./room-page-client";

stubWebAnimations();

const mocks = vi.hoisted(() => ({ load: vi.fn(), shareMember: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn(), push: vi.fn() }) }));
vi.mock("@/store/app-store", () => {
  const store = (selector: (state: { me: null }) => unknown) => selector({ me: null });
  store.persist = { rehydrate: () => Promise.resolve() };
  return { useAppStore: store };
});
vi.mock("@/account/application/sign-in-listener", () => ({ attachAuthListener: () => () => undefined }));
vi.mock("@/rooms/application/watch-room", () => ({ startRoomRealtime: () => () => undefined }));
vi.mock("@/rooms/application/room-invite", () => ({ getRoomJoinToken: () => null, captureRoomLink: () => null }));
vi.mock("@/rooms/infrastructure/room-credentials", () => ({ getRoomMemberToken: () => null }));
vi.mock("@/rooms/application/load-room", () => ({ loadRoom: mocks.load, mayBeLostResponse: () => false }));
vi.mock("@/rooms/application/finalize-room", () => ({
  readRoomFinalizationRoutes: () => Promise.resolve([]),
  finalizeRoom: vi.fn(),
}));
vi.mock("@/rooms/application/claim-item", () => ({
  setRoomClaim: vi.fn(),
  setRoomItemClaims: vi.fn(),
  setRoomShareMember: mocks.shareMember,
  setRoomItemSplitMode: vi.fn(),
}));

const ROOM_ID = "00000000-0000-4000-8000-000000000001";
const KEY = "dividimos_room_guide_seen";

interface RoomOptions {
  role?: RoomView["role"];
  status?: "open" | "closed";
  claims?: RoomClaim[];
  done?: boolean;
}

function room({ role = "host", status = "open", claims = [], done = false }: RoomOptions = {}): RoomView {
  const self = role === "host" ? "ana" : "bia";
  const person = (id: string, ordinal: number, displayName: string): RoomParticipant => ({
    id,
    ordinal,
    displayName,
    avatarUrl: null,
    isGuest: true,
    removed: false,
    erased: false,
    done: done && id === self,
  });
  const snapshot = {
    id: ROOM_ID,
    revision: 4,
    status,
    title: "Bar da esquina",
    occurredOn: "2026-09-19",
    serviceFeeBasisPoints: 0,
    fixedFeeCents: 0,
    discountCents: 0,
    totalCents: 1_000,
    selfParticipantId: self,
    items: [
      {
        id: "plate",
        ordinal: 0,
        revision: 2,
        description: "Prato",
        quantityMilliunits: 1_000,
        unitPriceCents: 1_000,
        totalPriceCents: 1_000,
        splitMode: "shared" as const,
      },
    ],
    participants: [person("ana", 0, "Ana"), person("bia", 1, "Bia")],
    claims,
    topic: null,
  };
  return role === "participant"
    ? { role, room: snapshot }
    : { role, room: snapshot, groupTarget: { kind: "new", name: "Bar" }, participantRefs: [] };
}

const mine: RoomClaim = { itemId: "plate", participantId: "bia", ticks: 120_000 };

function install(view: RoomView) {
  act(() => {
    useRoomStore.getState().install(view);
  });
}

async function open(view: RoomView) {
  mocks.load.mockImplementation(async () => {
    useRoomStore.getState().install(view);
    useRoomStore.getState().setConnected(ROOM_ID, true);
  });
  const rendered = render(<RoomPageClient roomId={ROOM_ID} />);
  await waitFor(() => expect(mocks.load).toHaveBeenCalled());
  await screen.findAllByText(/Bar da esquina/);
  return { ...rendered, user: userEvent.setup() };
}

function guide() {
  return screen.queryByRole("dialog", { name: "Como funciona" });
}

function invite() {
  return screen.queryByRole("dialog", { name: "Chamar pra sala" });
}

beforeEach(() => {
  resetRoomEdits();
  useRoomStore.getState().reset();
  mocks.load.mockReset();
  mocks.shareMember.mockReset();
  mocks.shareMember.mockReturnValue(new Promise(() => undefined));
  window.history.replaceState(null, "", `/room/${ROOM_ID}`);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("RoomPageClient first-use guide", () => {
  it.each(["host", "participant"] as const)("opens by itself for a new %s", async (role) => {
    await open(room({ role }));

    expect(guide()).toBeInTheDocument();
  });

  it.each([
    ["has already marked something", room({ role: "participant", claims: [mine] })],
    ["already said they picked everything", room({ role: "participant", done: true })],
    ["is in a closed room", room({ role: "participant", status: "closed" })],
    ["hosts a room in review", room({ status: "closed" })],
  ])("stays shut for someone who %s", async (_case, view) => {
    await open(view);

    expect(guide()).not.toBeInTheDocument();
  });

  it("does not open later when the marks are taken back", async () => {
    await open(room({ role: "participant", claims: [mine] }));

    install({ ...room({ role: "participant" }), room: { ...room({ role: "participant" }).room, revision: 5 } });

    expect(guide()).not.toBeInTheDocument();
  });

  it("leaves when the room closes and does not come back when it reopens", async () => {
    await open(room({ role: "participant" }));
    const next = (status: "open" | "closed", revision: number) => {
      const view = room({ role: "participant", status });
      return { ...view, room: { ...view.room, revision } };
    };

    install(next("closed", 5));
    await waitFor(() => expect(guide()).not.toBeInTheDocument());
    install(next("open", 6));

    expect(guide()).not.toBeInTheDocument();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("leaves the way clear for the message when the person is taken out of the room", async () => {
    await open(room({ role: "participant" }));
    const view = room({ role: "participant" });
    const participants = view.room.participants.map((person) => ({ ...person, removed: person.id === "bia" }));

    install({ ...view, room: { ...view.room, revision: 5, participants } });

    expect(await screen.findByRole("heading", { name: "Seu acesso foi removido" })).toBeVisible();
    await waitFor(() => expect(guide()).not.toBeInTheDocument());
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("stays open when somebody marks an item for the person", async () => {
    await open(room({ role: "participant" }));
    const view = room({ role: "participant", claims: [mine] });

    install({ ...view, room: { ...view.room, revision: 5 } });

    expect(guide()).toBeInTheDocument();
  });

  it.each(["host", "participant"] as const)("remembers Pular for the %s", async (role) => {
    const { user } = await open(room({ role }));

    await user.click(screen.getByRole("button", { name: "Pular" }));

    await waitFor(() => expect(guide()).not.toBeInTheDocument());
    expect(localStorage.getItem(KEY)).toBe(role);
  });

  it("remembers Escape", async () => {
    const { user } = await open(room({ role: "participant" }));

    await user.keyboard("{Escape}");

    await waitFor(() => expect(guide()).not.toBeInTheDocument());
    expect(localStorage.getItem(KEY)).toBe("participant");
  });

  it("remembers Começar on the last slide", async () => {
    const { user } = await open(room({ role: "participant" }));
    const track = screen.getByRole("group", { name: "1 de 3" }).parentElement!;
    Object.defineProperty(track, "clientWidth", { configurable: true, value: 360 });
    Object.defineProperty(track, "scrollLeft", { configurable: true, value: 720 });
    fireEvent.scroll(track);

    await user.click(screen.getByRole("button", { name: "Começar" }));

    await waitFor(() => expect(guide()).not.toBeInTheDocument());
    expect(localStorage.getItem(KEY)).toBe("participant");
  });

  it("opens again next time when the person leaves in the middle", async () => {
    const { unmount } = await open(room());
    unmount();

    expect(localStorage.getItem(KEY)).toBeNull();
    await open(room());
    expect(guide()).toBeInTheDocument();
  });

  it("holds the invite dialog until the guide closes", async () => {
    window.history.replaceState(null, "", `/room/${ROOM_ID}?invite=1`);
    const { user } = await open(room());
    expect(guide()).toBeInTheDocument();
    expect(invite()).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Pular" }));

    expect(await screen.findByRole("dialog", { name: "Chamar pra sala" })).toBeInTheDocument();
  });

  it("opens the invite dialog right away when the guide was seen", async () => {
    localStorage.setItem(KEY, "host");
    window.history.replaceState(null, "", `/room/${ROOM_ID}?invite=1`);

    await open(room());

    expect(invite()).toBeInTheDocument();
    expect(guide()).not.toBeInTheDocument();
  });

  it("opens from the host menu without bringing up the invite", async () => {
    localStorage.setItem(KEY, "host");
    const { user } = await open(room());

    await user.click(screen.getByRole("button", { name: "Mais" }));
    await user.click(await screen.findByRole("button", { name: "Como funciona" }));
    expect(guide()).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Pular" }));

    await waitFor(() => expect(guide()).not.toBeInTheDocument());
    expect(invite()).not.toBeInTheDocument();
  });

  it("opens from the participant header", async () => {
    localStorage.setItem(KEY, "participant");
    const { user } = await open(room({ role: "participant" }));
    expect(guide()).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Como funciona" }));

    expect(guide()).toBeInTheDocument();
  });

  it("shows nothing to a returning host who is a guest in another room", async () => {
    localStorage.setItem(KEY, "host");

    await open(room({ role: "participant" }));

    expect(guide()).not.toBeInTheDocument();
  });

  it("shows the host guide to a former participant who now hosts", async () => {
    localStorage.setItem(KEY, "participant");

    await open(room());

    expect(guide()).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Chame a galera" })).toBeInTheDocument();
  });

  it("shows nothing and keeps working when storage throws", async () => {
    const blocked = () => {
      throw new Error("blocked");
    };
    vi.spyOn(localStorage, "getItem").mockImplementation(blocked);
    vi.spyOn(localStorage, "setItem").mockImplementation(blocked);
    const { user } = await open(room({ role: "participant" }));
    expect(guide()).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Como funciona" }));
    await user.click(screen.getByRole("button", { name: "Pular" }));
    await waitFor(() => expect(guide()).not.toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Marcar Prato" }));

    expect(screen.getByRole("button", { name: "Tirar Prato" })).toBeInTheDocument();
  });
});
