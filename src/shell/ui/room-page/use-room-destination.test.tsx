import { act, renderHook, waitFor } from "@testing-library/react";
import { withoutOpenedIdentity } from "@/groups/domain/group-snapshot";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RoomView } from "@/rooms/domain/room";
import { useAppStore } from "@/store/app-store";
import { dmSnapshot, me, namedMember, snapshot } from "@/test/store-fixtures";
import { useRoomDestination } from "./use-room-destination";

const mocks = vi.hoisted(() => ({ loadRoomGroup: vi.fn() }));
vi.mock("@/rooms/application/load-room-group", () => ({ loadRoomGroup: mocks.loadRoomGroup }));

const participant = (id: string, ordinal: number, displayName: string) => ({
  id,
  ordinal,
  displayName,
  avatarUrl: null,
  isGuest: false,
  erased: false,
  removed: false,
  done: false,
});

const view: Extract<RoomView, { role: "host" }> = {
  role: "host",
  groupTarget: { kind: "existing", groupId: "g1" },
  participantRefs: [],
  room: {
    id: "00000000-0000-4000-8000-000000000001",
    status: "closed",
    revision: 4,
    title: "Boteco da Esquina",
    occurredOn: "2026-12-18",
    serviceFeeBasisPoints: 0,
    fixedFeeCents: 0,
    discountCents: 0,
    totalCents: 1_000,
    selfParticipantId: "p-me",
    items: [],
    participants: [
      participant("p-me", 0, me.name),
      participant("p-bob", 1, "Bob Reis"),
      participant("p-rafa", 2, "Rafa Moreira"),
      participant("p-duda", 3, "Duda Lins"),
    ],
    claims: [],
    topic: null,
  },
};
const routes = [
  { roomParticipantId: "p-me", userId: me.id },
  { roomParticipantId: "p-bob", userId: "user-2" },
  { roomParticipantId: "p-rafa", userId: "user-9" },
  { roomParticipantId: "p-duda", userId: "user-4" },
];
const group = snapshot("g1", {
  members: [
    namedMember(me.id, "accepted", me.name),
    namedMember("user-2", "accepted", "Bob Reis"),
    namedMember("user-4", "invited", "Duda Lins"),
  ],
});
const READ = { status: "read", place: { kind: "group", snapshot: group }, joiningIds: ["p-rafa", "p-duda"] };

beforeEach(() => {
  vi.clearAllMocks();
  useAppStore.getState().reset();
  useAppStore.setState({ me });
});

describe("useRoomDestination", () => {
  it("waits for the group's real name instead of the one kept on the device", async () => {
    useAppStore.setState({ groups: { g1: withoutOpenedIdentity(group) } });
    let arrive = () => undefined as void;
    mocks.loadRoomGroup.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          arrive = resolve;
        }),
    );
    const { result } = renderHook(() => useRoomDestination(view, routes));
    expect(result.current).toEqual({ status: "reading" });

    await act(async () => {
      useAppStore.setState({ groups: { g1: group } });
      arrive();
    });

    expect(result.current).toEqual(READ);
  });

  it("counts everyone signed in but the host for a new group, with nothing to read", () => {
    const { result } = renderHook(() =>
      useRoomDestination({ ...view, groupTarget: { kind: "new", name: "Sexta no bar" } }, routes),
    );

    expect(result.current).toEqual({
      status: "read",
      place: { kind: "new", name: "Sexta no bar" },
      joiningIds: ["p-bob", "p-rafa", "p-duda"],
    });
    expect(mocks.loadRoomGroup).not.toHaveBeenCalled();
  });

  it("adds nobody to a conversation, even when its read fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const bob = namedMember("user-2", "accepted", "Bob Reis").user;
    const conversation = { ...dmSnapshot("g1"), dmCounterparty: bob };
    useAppStore.setState({ groups: { g1: conversation } });
    mocks.loadRoomGroup.mockRejectedValueOnce(new Error("offline"));
    const { result } = renderHook(() => useRoomDestination(view, routes));
    await act(async () => undefined);

    expect(result.current).toEqual({
      status: "read",
      place: { kind: "group", snapshot: conversation },
      joiningIds: [],
    });
  });

  it("offers another try when the group could not be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    useAppStore.setState({ groups: { g1: withoutOpenedIdentity(group) } });
    mocks.loadRoomGroup.mockRejectedValueOnce(new Error("offline"));
    const { result } = renderHook(() => useRoomDestination(view, routes));
    await waitFor(() => expect(result.current).toMatchObject({ status: "failed", retrying: false }));

    mocks.loadRoomGroup.mockImplementation(async () => {
      useAppStore.setState({ groups: { g1: group } });
    });
    await act(async () => {
      if (result.current.status === "failed") result.current.retry();
    });

    expect(result.current).toEqual(READ);
  });
});
