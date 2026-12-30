import { type DecodeFn, resetKeysTest, useLocalAccount as openLocalAccount } from "@/test/keys-test-support";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ScannedReceipt } from "@/expenses/domain/receipt";
import { ScannedItemsReview } from "@/expenses/ui/receipt/scanned-items-review";
import { commitEpoch } from "@/keys/application/load-group-keys";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { resetRoomRuntime } from "@/rooms/application/reset-rooms";
import { useRoomStore } from "@/rooms/application/room-store";
import type { RoomStatus } from "@/rooms/domain/room";
import { getRoomKeyBytes, localJoinToken } from "@/rooms/infrastructure/room-credentials";
import { sealRoomPerson } from "@/rooms/infrastructure/room-draft-format";
import { rpc } from "@/shared/backend/rpc";
import { currentSession } from "@/shared/backend/session";
import { toPgBytea } from "@/shared/kernel/bytes";
import { RequestError, type RequestErrorCode } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { G1, ME, OTHER } from "@/test/keys-test-fixtures";
import { useOpenRoomFromDraft } from "./use-open-room-from-draft";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const SOON = { timeout: 10_000 };
const NO_ANSWER = "Não deu para falar com o servidor. Tente de novo.";
const NIVALDO_SEAT = "5a2f7a1e-1c0b-4d7b-9a53-1222217142c2";

const receipt: ScannedReceipt = {
  merchant: "Boteco da Valdirene",
  items: [
    { description: "Torresmo", quantity: 1, unitPriceCents: 3_890, totalCents: 3_890 },
    { description: "Chope", quantity: 3, unitPriceCents: 1_290, totalCents: 3_870 },
  ],
  printedSubtotalCents: 7_760,
  adjustments: [{ label: "Serviço 10%", kind: "service_fee", amountCents: 776, percentBasisPoints: 1_000 }],
  totalCents: 8_536,
};

type CreateArgs = {
  p_room_id: string;
  p_group_target: { kind: "new" } | { kind: "existing"; groupId: string };
  p_header_ct: string;
  p_summary_ct: string;
  p_items: { id: string; ordinal: number; quantityMilliunits: number; ct: string; splitMode: string }[];
  p_participants: { id: string; userId: string | null; ct: string }[];
  p_join_token: string;
};
type StoredRoom = {
  created: CreateArgs;
  status: RoomStatus;
  joined: { id: string; userId: string; ct: string }[];
};
type Fate = "request_lost" | "answer_lost" | "answer_unreadable" | "arrives_late" | RequestErrorCode;

let server: Map<string, StoredRoom>;
let onTheWay: (() => unknown)[];
let announced: string[];
let fates: { create_assignment_room: Fate[]; get_assignment_room: Fate[] };

function sealedView({ created, status, joined }: StoredRoom): unknown {
  const seats = [...created.p_participants, ...joined];
  return {
    role: "host",
    room: {
      id: created.p_room_id,
      revision: joined.length,
      status,
      headerCt: created.p_header_ct,
      summaryCt: created.p_summary_ct,
      selfParticipantId: created.p_participants[0].id,
      items: created.p_items.map((item) => ({ ...item, revision: 0 })),
      participants: seats.map(({ id, ct }, ordinal) => ({
        id,
        ordinal,
        isGuest: false,
        removed: false,
        erased: false,
        done: false,
        personCt: ct,
      })),
      claims: [],
      topic: null,
    },
    groupTarget: created.p_group_target,
    participantRefs: seats.map(({ id, userId }) => ({ participantId: id, kind: "user", id: userId })),
  };
}

function storeRoom(args: CreateArgs): unknown {
  const stored = server.get(args.p_room_id);
  if (stored === undefined) {
    const room: StoredRoom = { created: args, status: "open", joined: [] };
    server.set(args.p_room_id, room);
    return sealedView(room);
  }
  const isExactRepeat = stored.joined.length === 0 && JSON.stringify(stored.created) === JSON.stringify(args);
  if (!isExactRepeat) throw new RequestError("invalid_argument");
  if (stored.status === "cancelled") throw new RequestError("room_cancelled");
  return sealedView(stored);
}

function readRoom(roomId: string): unknown {
  const stored = server.get(roomId);
  if (stored === undefined) throw new RequestError("not_a_member");
  if (stored.status === "cancelled") throw new RequestError("room_cancelled");
  return sealedView(stored);
}

function carry(fate: Fate | undefined, run: () => unknown): unknown {
  switch (fate) {
    case undefined:
      return run();
    case "answer_unreadable":
      return { fromANewerServer: run() };
    case "answer_lost":
      run();
      break;
    case "arrives_late":
      onTheWay.push(run);
      break;
    case "request_lost":
      break;
    default:
      throw new RequestError(fate);
  }
  throw new RequestError("network");
}

function serve(name: string, args: CreateArgs): unknown {
  switch (name) {
    case "create_assignment_room":
      return carry(fates.create_assignment_room.shift(), () => storeRoom(args));
    case "get_assignment_room":
      return carry(fates.get_assignment_room.shift(), () => readRoom(args.p_room_id));
    case "announce_assignment_room":
      announced.push(args.p_room_id);
      return { eventId: 41 };
    default:
      throw new RequestError("unknown", { message: `unexpected rpc: ${name}` });
  }
}

function ReceiptOnScreen({ groupId }: { groupId: string | null }) {
  const { shareReceipt, pending, error, leaveReceipt } = useOpenRoomFromDraft({
    host: { id: ME, name: "Valdirene Couto" },
    groupId,
  });
  const [scan, setScan] = useState(1);
  return (
    <ScannedItemsReview
      key={scan}
      result={receipt}
      initialOccurredOn="2026-12-27"
      onConfirm={() => undefined}
      onShare={(...reviewed) => void shareReceipt(...reviewed)}
      sharePending={pending}
      shareError={error}
      onCancel={() => {
        leaveReceipt();
        setScan((previous) => previous + 1);
      }}
    />
  );
}

function openReceipt(groupId: string | null = null): { user: UserEvent; leave: () => void } {
  const { unmount } = render(<ReceiptOnScreen groupId={groupId} />);
  return { user: userEvent.setup(), leave: unmount };
}

async function tapCreate(user: UserEvent): Promise<void> {
  await user.click(await screen.findByRole("button", { name: "Criar sala de divisão" }));
}

async function tapCreateAndLoseTheSignal(user: UserEvent, lost: Fate): Promise<void> {
  fates = { create_assignment_room: [lost], get_assignment_room: ["request_lost"] };
  await tapCreate(user);
  expect(await screen.findByRole("alert", undefined, SOON)).toHaveTextContent(NO_ANSWER);
}

function unlockGroup(): Promise<void> {
  return commitEpoch({
    groupId: G1,
    epoch: 1,
    raw: new Uint8Array(32).fill(22),
    session: currentSession(),
    ownerId: ME,
  });
}

async function openedRoomId(): Promise<string> {
  await waitFor(() => expect(router.replace).toHaveBeenCalledTimes(1), SOON);
  const [[path]] = router.replace.mock.calls;
  return new URL(String(path), "https://dividimos.test").pathname.replace("/room/", "");
}

function namesIn(roomId: string): string[] | undefined {
  return useRoomStore.getState().rooms[roomId]?.view?.room.participants.map(({ displayName }) => displayName);
}

beforeEach(async () => {
  await resetKeysTest();
  localStorage.clear();
  resetRoomRuntime();
  useAppStore.getState().reset();
  await openLocalAccount();
  server = new Map();
  onTheWay = [];
  announced = [];
  fates = { create_assignment_room: [], get_assignment_room: [] };
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(null, { status: 204 })),
  );
  vi.mocked(rpc).mockImplementation(async (name: string, args: unknown, decode: DecodeFn) => {
    const decoded = decode(serve(name, args as CreateArgs));
    if (!decoded.ok) throw new RequestError("invalid_wire", { cause: decoded.issue });
    return decoded.value;
  });
});

describe("opening a room on a bad signal", () => {
  it("opens the one room it made when the answer is lost and the button is tapped again", async () => {
    const { user } = openReceipt();
    await tapCreateAndLoseTheSignal(user, "answer_lost");
    expect(server.size).toBe(1);

    await tapCreate(user);

    const roomId = await openedRoomId();
    expect([...server.keys()]).toEqual([roomId]);
    expect(localJoinToken(roomId)).toBe(server.get(roomId)?.created.p_join_token);
    expect(useRoomStore.getState().rooms[roomId]?.view?.room.totalCents).toBe(8_536);
  });

  it("makes one room when the first request only arrives after the second tap", async () => {
    const { user } = openReceipt();
    await tapCreateAndLoseTheSignal(user, "arrives_late");
    expect(server.size).toBe(0);

    await tapCreate(user);
    const roomId = await openedRoomId();
    const [lateRequest] = onTheWay;

    expect(lateRequest).toThrow(RequestError);
    expect([...server.keys()]).toEqual([roomId]);
  });

  it("makes one room when its answer cannot be read", async () => {
    const { user } = openReceipt();
    await tapCreateAndLoseTheSignal(user, "answer_unreadable");
    expect(server.size).toBe(1);

    await tapCreate(user);

    const roomId = await openedRoomId();
    expect([...server.keys()]).toEqual([roomId]);
  });

  it("says why the second try was refused instead of opening the room", async () => {
    await unlockGroup();
    const { user } = openReceipt(G1);
    await tapCreateAndLoseTheSignal(user, "answer_lost");
    fates.create_assignment_room = ["not_a_member"];

    await tapCreate(user);

    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Você não faz parte desse grupo."), SOON);
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("opens the room a group member already joined, and tells the group", async () => {
    await unlockGroup();
    const { user } = openReceipt(G1);
    await tapCreateAndLoseTheSignal(user, "answer_lost");
    const [[roomId, room]] = server;
    const roomKey = getRoomKeyBytes(roomId);
    if (roomKey === null) throw new Error("the phone forgot the key of the room it asked for");
    const ct = await sealRoomPerson({
      roomId,
      slotId: NIVALDO_SEAT,
      key: await importAeadKey(roomKey),
      person: { v: 1, displayName: "Nivaldo Serra", avatarUrl: null },
    });
    room.joined.push({ id: NIVALDO_SEAT, userId: OTHER, ct: toPgBytea(ct) });

    await tapCreate(user);

    expect(await openedRoomId()).toBe(roomId);
    expect(server.size).toBe(1);
    expect(namesIn(roomId)).toEqual(["Valdirene Couto", "Nivaldo Serra"]);
    await waitFor(() => expect(announced).toEqual([roomId]));
  });

  it("makes one room when the signal drops a second time before the session expires", async () => {
    const { user } = openReceipt();
    await tapCreateAndLoseTheSignal(user, "answer_lost");
    fates = { create_assignment_room: ["request_lost"], get_assignment_room: ["request_lost"] };
    await tapCreate(user);
    expect(await screen.findByRole("alert", undefined, SOON)).toHaveTextContent(NO_ANSWER);
    fates.create_assignment_room = ["unauthenticated"];
    await tapCreate(user);
    await waitFor(
      () => expect(screen.getByRole("alert")).toHaveTextContent("Sua sessão expirou. É preciso entrar de novo."),
      SOON,
    );

    await tapCreate(user);

    const roomId = await openedRoomId();
    expect([...server.keys()]).toEqual([roomId]);
  });

  it.each<RoomStatus>(["cancelled", "finalized"])(
    "makes a new room for the same receipt when the one whose answer was lost is already %s",
    async (status) => {
      const first = openReceipt();
      await tapCreateAndLoseTheSignal(first.user, "answer_lost");
      const [[lostId, room]] = server;
      room.status = status;
      first.leave();

      const { user } = openReceipt();
      await tapCreate(user);

      const roomId = await openedRoomId();
      expect(roomId).not.toBe(lostId);
      expect([...server.keys()]).toEqual([lostId, roomId]);
    },
  );

  it("makes a second room for another receipt that reads the same", async () => {
    const { user } = openReceipt();
    await tapCreateAndLoseTheSignal(user, "answer_lost");
    const [[lostId]] = server;
    await user.click(screen.getByRole("button", { name: "Voltar" }));
    await user.click(await screen.findByRole("button", { name: "Descartar" }));

    await tapCreate(user);

    const roomId = await openedRoomId();
    expect(roomId).not.toBe(lostId);
    expect([...server.keys()]).toEqual([lostId, roomId]);
  });

  it("opens a room with the corrected receipt when it changed after the lost answer", async () => {
    const { user } = openReceipt();
    await tapCreateAndLoseTheSignal(user, "answer_lost");
    const merchant = screen.getByRole("textbox", { name: "Nome do estabelecimento" });
    await user.clear(merchant);
    await user.type(merchant, "Boteco do Nivaldo");

    await tapCreate(user);

    const roomId = await openedRoomId();
    expect(useRoomStore.getState().rooms[roomId]?.view?.room.title).toBe("Boteco do Nivaldo");
  });
});
