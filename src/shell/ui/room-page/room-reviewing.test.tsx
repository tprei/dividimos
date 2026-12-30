import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GroupGuest } from "@/ledger/domain/spending";
import type { FinalizeRoomInput } from "@/rooms/application/finalize-room";
import type { RoomView } from "@/rooms/domain/room";
import { useAppStore } from "@/store/app-store";
import { me, member, snapshot } from "@/test/store-fixtures";
import { RoomReviewing } from "./room-reviewing";
import type { RoomEntry } from "./use-room-entry";
import { useRoomReview } from "./use-room-review";

const mocks = vi.hoisted(() => ({ finalizeRoom: vi.fn(), loadRoomGroup: vi.fn(async () => undefined) }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn(), push: vi.fn() }) }));
vi.mock("@/rooms/application/load-room-group", () => ({ loadRoomGroup: mocks.loadRoomGroup }));
vi.mock("@/rooms/application/finalize-room", () => ({
  finalizeRoom: mocks.finalizeRoom,
  readRoomFinalizationRoutes: async () => [
    { roomParticipantId: "host", userId: me.id },
    { roomParticipantId: "seat-joao", userId: null },
    { roomParticipantId: "seat-leo", userId: null },
  ],
}));

const groupGuest = (id: string, displayName: string): GroupGuest => ({ id, displayName, expenseId: "boat", billCount: 1 });
const joao = groupGuest("guest-joao", "João");
const bia = groupGuest("guest-bia", "Bia");

const person = (id: string, ordinal: number, displayName: string) => ({
  id, ordinal, displayName, avatarUrl: null, isGuest: id !== "host", removed: false, erased: false, done: true,
});

/** João and Léo came in without an account, and the bill goes to a group that already has a João. */
const view: Extract<RoomView, { role: "host" }> = {
  role: "host",
  groupTarget: { kind: "existing", groupId: "g1" },
  participantRefs: [{ participantId: "host", ref: { kind: "user", userId: me.id } }],
  room: {
    id: "room-1", revision: 4, status: "closed", title: "Boteco", occurredOn: "2026-12-29", serviceFeeBasisPoints: 0,
    fixedFeeCents: 0, discountCents: 0, totalCents: 9_000, selfParticipantId: "host", topic: null,
    items: [{
      id: "pizza", ordinal: 0, revision: 1, description: "Pizza", quantityMilliunits: 1_000,
      unitPriceCents: 9_000, totalPriceCents: 9_000, splitMode: "shared",
    }],
    participants: [person("host", 0, "Marina"), person("seat-joao", 1, "joao"), person("seat-leo", 2, "Léo")],
    claims: ["host", "seat-joao", "seat-leo"].map((participantId) => ({ itemId: "pizza", participantId, ticks: 40_000 })),
  },
};

function ReviewScreen({ fixingPicks = false }: { fixingPicks?: boolean }) {
  const room = { accountId: me.id, view, connected: true, entry: undefined, pageError: null, setPageError: () => undefined } as unknown as RoomEntry;
  const review = useRoomReview("room-1", room);
  return fixingPicks ? null : (
    <RoomReviewing view={view} room={room} review={review} removingSomeone={false} onBack={() => undefined} />
  );
}

function publish(guests: GroupGuest[]) {
  useAppStore.setState({ me, groups: { g1: snapshot("g1", { members: [member(me.id, "accepted")], guests }) } });
}

const people = () => within(screen.getByRole("list", { name: "Quem entrou sem conta" })).getAllByRole("listitem")
  .map((row) => row.textContent);

async function sayWhoIs(name: string, answer: RegExp) {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: `Trocar ${name}` }));
  await user.click(within(await screen.findByRole("dialog", { name: `Quem é ${name}?` })).getByRole("button", { name: answer }));
}

async function recordedGuests() {
  await userEvent.setup().click(screen.getByRole("button", { name: /^Registrar conta/ }));
  expect(mocks.finalizeRoom).toHaveBeenCalledTimes(1);
  const [{ knownGuests }] = mocks.finalizeRoom.mock.calls[0] as [FinalizeRoomInput];
  return Object.fromEntries([...(knownGuests ?? [])].map(([seat, { id }]) => [seat, id]));
}

beforeEach(() => {
  mocks.finalizeRoom.mockReset().mockReturnValue(new Promise(() => undefined));
  useAppStore.getState().reset();
});

describe("recording a room where somebody is already a guest of the group", () => {
  it("shows who was recognized by name, and records them as that guest", async () => {
    publish([joao, bia]);
    render(<ReviewScreen />);
    await screen.findByRole("heading", { name: "Quem entrou sem conta" });

    expect(people()).toEqual([expect.stringContaining("já está no grupo"), expect.stringContaining("pessoa nova no grupo")]);
    expect(await recordedGuests()).toEqual({ "seat-joao": joao.id });
  });

  it("lets the host say who somebody is, and never turns two people into one guest", async () => {
    publish([joao, bia]);
    render(<ReviewScreen />);
    await screen.findByRole("heading", { name: "Quem entrou sem conta" });
    await sayWhoIs("Léo", /^João/);

    expect(people()).toEqual([expect.stringContaining("pessoa nova no grupo"), expect.stringContaining("já está no grupo como João")]);
    expect(await recordedGuests()).toEqual({ "seat-leo": joao.id });
  });

  it("keeps what the host said while the picks are being fixed", async () => {
    publish([joao]);
    const { rerender } = render(<ReviewScreen />);
    await screen.findByRole("heading", { name: "Quem entrou sem conta" });
    await sayWhoIs("joao", /pessoa nova/);
    rerender(<ReviewScreen fixingPicks />);
    rerender(<ReviewScreen />);
    await screen.findByRole("heading", { name: "Quem entrou sem conta" });

    expect(people()[0]).toContain("pessoa nova no grupo");
    expect(await recordedGuests()).toEqual({});
  });

  it("asks nothing in a group without guests", async () => {
    publish([]);
    render(<ReviewScreen />);
    await screen.findByRole("heading", { name: "Quadro final" });

    expect(screen.queryByRole("heading", { name: "Quem entrou sem conta" })).not.toBeInTheDocument();
  });
});
