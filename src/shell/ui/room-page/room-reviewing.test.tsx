import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GroupGuest } from "@/ledger/domain/spending";
import type { FinalizeRoomInput } from "@/rooms/application/finalize-room";
import type { RoomView } from "@/rooms/domain/room";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { me, member, namedMember, snapshot } from "@/test/store-fixtures";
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

const groupGuest = (id: string, displayName: string): GroupGuest => ({
  id,
  displayName,
  expenseId: "boat",
  billCount: 1,
});
const joao = groupGuest("guest-joao", "João");
const bia = groupGuest("guest-bia", "Bia");

const person = (id: string, ordinal: number, displayName: string) => ({
  id,
  ordinal,
  displayName,
  avatarUrl: null,
  isGuest: id !== "host",
  removed: false,
  erased: false,
  done: true,
});

/** João and Léo came in without an account. The bill goes to a group that may already have a João. */
const view: Extract<RoomView, { role: "host" }> = {
  role: "host",
  groupTarget: { kind: "existing", groupId: "g1" },
  participantRefs: [{ participantId: "host", ref: { kind: "user", userId: me.id } }],
  room: {
    id: "room-1",
    revision: 4,
    status: "closed",
    title: "Boteco",
    occurredOn: "2026-12-29",
    serviceFeeBasisPoints: 0,
    fixedFeeCents: 0,
    discountCents: 0,
    totalCents: 9_000,
    selfParticipantId: "host",
    topic: null,
    items: [
      {
        id: "pizza",
        ordinal: 0,
        revision: 1,
        description: "Pizza",
        quantityMilliunits: 1_000,
        unitPriceCents: 9_000,
        totalPriceCents: 9_000,
        splitMode: "shared",
      },
    ],
    participants: [person("host", 0, "Marina"), person("seat-joao", 1, "joao"), person("seat-leo", 2, "Léo")],
    claims: ["host", "seat-joao", "seat-leo"].map((participantId) => ({
      itemId: "pizza",
      participantId,
      ticks: 40_000,
    })),
  },
};

function ReviewScreen({ fixingPicks = false }: { fixingPicks?: boolean }) {
  const room = {
    accountId: me.id,
    view,
    connected: true,
    entry: undefined,
    pageError: null,
    setPageError: () => undefined,
  } as unknown as RoomEntry;
  const review = useRoomReview("room-1", room);
  return fixingPicks ? null : (
    <RoomReviewing view={view} room={room} review={review} removingSomeone={false} onBack={() => undefined} />
  );
}

function publish(guests: GroupGuest[]) {
  useAppStore.setState({ me, groups: { g1: snapshot("g1", { members: [member(me.id, "accepted")], guests }) } });
}

const people = () =>
  within(screen.getByRole("list", { name: "Convidados" }))
    .getAllByRole("listitem")
    .map((row) => row.textContent);
const save = () => screen.getByRole("button", { name: /^Registrar conta/ });

/** João made an account and claimed his place while the host was reviewing the room. */
function joaoClaims() {
  useAppStore.setState({
    groups: {
      g1: snapshot("g1", {
        members: [member(me.id, "accepted"), namedMember("user-joao", "accepted", "João Prado")],
        guests: [bia],
        formerGuests: [{ id: joao.id, displayName: joao.displayName, claimedBy: "user-joao" }],
      }),
    },
  });
}

async function sayWhoIs(name: string, answer: RegExp) {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: new RegExp(`^Quem é ${name}\\?`) }));
  await user.click(
    within(await screen.findByRole("dialog", { name: `Quem é ${name}?` })).getByRole("button", { name: answer }),
  );
}

async function recordedGuests() {
  await userEvent.setup().click(save());
  expect(mocks.finalizeRoom).toHaveBeenCalled();
  const [{ knownGuests }] = mocks.finalizeRoom.mock.lastCall as [FinalizeRoomInput];
  return Object.fromEntries([...(knownGuests ?? [])].map(([seat, { id, claimed }]) => [seat, { id, claimed }]));
}

beforeEach(() => {
  mocks.finalizeRoom.mockReset().mockReturnValue(new Promise(() => undefined));
  mocks.loadRoomGroup.mockReset().mockResolvedValue(undefined);
  useAppStore.getState().reset();
});

describe("recording a room where somebody can already be a guest of the group", () => {
  it("records everybody as somebody new with only the save tapped, told apart from a guest called the same", async () => {
    publish([joao, bia]);
    render(<ReviewScreen />);
    await screen.findByRole("heading", { name: "Convidados" });

    expect(people()).toEqual(["joao 2Novo convidado", "LéoNovo convidado"]);
    expect(within(screen.getByRole("region", { name: "Por pessoa" })).getByText("joao 2")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Escolher/ })).not.toBeInTheDocument();
    expect(await recordedGuests()).toEqual({});
  });

  it("ties somebody to a guest of the group only when the host picks them, and to one person only", async () => {
    publish([joao]);
    render(<ReviewScreen />);
    await screen.findByRole("heading", { name: "Convidados" });
    await sayWhoIs("joao", /^João/);
    expect(people()).toEqual(["joaoConvidado existente", "LéoNovo convidado"]);
    expect(screen.queryByRole("button", { name: /^Quem é Léo\?/ })).not.toBeInTheDocument();

    await sayWhoIs("joao", /Novo convidado/);
    await sayWhoIs("Léo", /^João/);
    expect(people()).toEqual(["joao 2Novo convidado", "LéoJoão"]);
    expect(await recordedGuests()).toEqual({ "seat-leo": { id: joao.id, claimed: false } });
  });

  it("asks again about the one person whose guest made an account during the review", async () => {
    publish([joao, bia]);
    render(<ReviewScreen />);
    await screen.findByRole("heading", { name: "Convidados" });
    await sayWhoIs("joao", /^João/);
    await sayWhoIs("Léo", /^Bia/);
    act(joaoClaims);

    expect(people()).toEqual(["joaoEscolher", "LéoBia"]);
    await userEvent.setup().click(save());
    expect(screen.getByRole("alert")).toHaveTextContent("Falta dizer quem é joao.");
    expect(mocks.finalizeRoom).not.toHaveBeenCalled();

    await sayWhoIs("joao", /João Prado/);
    expect(people()[0]).toContain("@");
    expect(await recordedGuests()).toEqual({
      "seat-joao": { id: joao.id, claimed: true },
      "seat-leo": { id: bia.id, claimed: false },
    });
  });

  it("asks again after a refusal, when the picked guest made an account just before the save", async () => {
    publish([joao, bia]);
    mocks.finalizeRoom.mockRejectedValueOnce(new RequestError("guest_already_claimed"));
    render(<ReviewScreen />);
    await screen.findByRole("heading", { name: "Convidados" });
    await sayWhoIs("joao", /^João/);
    mocks.loadRoomGroup.mockClear().mockImplementation(async () => {
      joaoClaims();
      return undefined;
    });
    await userEvent.setup().click(save());

    await waitFor(() => expect(people()[0]).toBe("joaoEscolher"));
    expect(mocks.loadRoomGroup).toHaveBeenCalledExactlyOnceWith("g1");
    await waitFor(() => expect(save()).toBeEnabled());
    await sayWhoIs("joao", /Novo convidado/);
    expect(await recordedGuests()).toEqual({});
    expect(mocks.finalizeRoom).toHaveBeenCalledTimes(2);
  });

  it("keeps who the host picked while the choices of the room are being fixed", async () => {
    publish([joao]);
    const { rerender } = render(<ReviewScreen />);
    await screen.findByRole("heading", { name: "Convidados" });
    await sayWhoIs("joao", /^João/);
    rerender(<ReviewScreen fixingPicks />);
    rerender(<ReviewScreen />);
    await screen.findByRole("heading", { name: "Convidados" });

    expect(people()[0]).toBe("joaoConvidado existente");
    expect(await recordedGuests()).toEqual({ "seat-joao": { id: joao.id, claimed: false } });
  });

  it("asks nothing in a group without guests", async () => {
    publish([]);
    render(<ReviewScreen />);
    await screen.findByRole("heading", { name: "Quadro final" });

    expect(screen.queryByRole("heading", { name: "Convidados" })).not.toBeInTheDocument();
  });
});
