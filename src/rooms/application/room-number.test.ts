import { respondWith, resetKeysTest } from "@/test/keys-test-support";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { newRoom } from "@/app/design/screens/sample/rooms";
import { useRoomStore } from "@/rooms/application/room-store";
import { roomLinkFragment } from "@/rooms/domain/room-fragment";
import { isRoomNumber } from "@/rooms/domain/room-number";
import { readCredentials, writeCredentials } from "@/rooms/infrastructure/room-credentials";
import { rpc } from "@/shared/backend/rpc";
import { toBase64Url } from "@/shared/kernel/bytes";
import { RequestError } from "@/shared/kernel/request-error";
import { findRoomByNumber, foundBill, roomNumber } from "./room-number";

const ROOM = newRoom.room.id;
const ROOM_KEY = new Uint8Array(32).fill(3);
const JOIN_TOKEN = `armj1_${"A".repeat(43)}`;
const NEW_JOIN_TOKEN = `armj1_${"B".repeat(43)}`;
const LIFETIME_SECONDS = 300;

const live = new Map<string, string>();

function argsOfLastCall(): Record<string, string> {
  return { ...(vi.mocked(rpc).mock.lastCall?.[1] as Record<string, string>) };
}

function hostRoom(joinToken = JOIN_TOKEN) {
  writeCredentials(ROOM, { ...readCredentials(ROOM), joinToken, roomKey: toBase64Url(ROOM_KEY) });
}

beforeEach(async () => {
  vi.stubGlobal("window", { localStorage });
  localStorage.clear();
  live.clear();
  await resetKeysTest();
  respondWith({
    set_assignment_room_number: () => {
      const { p_lookup = "", p_invite_ct = "" } = argsOfLastCall();
      live.clear();
      live.set(p_lookup, p_invite_ct);
      return { lifetimeSeconds: LIFETIME_SECONDS };
    },
    find_assignment_room_number: () => ({ inviteCt: live.get(argsOfLastCall().p_lookup ?? "") ?? null }),
  });
  useRoomStore.getState().install(newRoom);
  hostRoom();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("leads whoever types the number to the same link as the QR code, and says whose bill it is", async () => {
  expect(foundBill(ROOM)).toBeNull();
  const { digits } = await roomNumber(ROOM);

  expect(isRoomNumber(digits)).toBe(true);
  expect(await findRoomByNumber(digits)).toBe(`/room/${ROOM}#${roomLinkFragment(JOIN_TOKEN, ROOM_KEY)}`);
  expect(foundBill(ROOM)).toEqual({ title: newRoom.room.title, host: newRoom.room.participants[0]?.displayName });
});

it("tells the server neither the number, the invite nor whose bill it is", async () => {
  const { digits } = await roomNumber(ROOM);

  const { p_lookup = "", p_invite_ct = "" } = argsOfLastCall();
  for (const secret of [digits, JOIN_TOKEN, newRoom.room.title]) {
    expect(p_lookup + p_invite_ct).not.toContain(Buffer.from(secret).toString("hex"));
  }
  expect(p_invite_ct).not.toContain(Buffer.from(ROOM_KEY).toString("hex"));
});

it("keeps the same number while it lasts", async () => {
  const number = await roomNumber(ROOM);

  expect(await roomNumber(ROOM)).toEqual(number);
  expect(rpc).toHaveBeenCalledTimes(1);
});

it("makes another number after five minutes", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const { expiresAt } = await roomNumber(ROOM);
  expect(expiresAt - Date.now()).toBe(LIFETIME_SECONDS * 1000);

  vi.setSystemTime(expiresAt);
  const next = await roomNumber(ROOM);

  expect(rpc).toHaveBeenCalledTimes(2);
  expect(next.expiresAt).toBeGreaterThan(expiresAt);
});

it("makes another number for a new link", async () => {
  await roomNumber(ROOM);
  hostRoom(NEW_JOIN_TOKEN);

  const { digits } = await roomNumber(ROOM);

  expect(await findRoomByNumber(digits)).toBe(`/room/${ROOM}#${roomLinkFragment(NEW_JOIN_TOKEN, ROOM_KEY)}`);
});

it("refuses a number that opens nothing", async () => {
  await expect(findRoomByNumber("4827")).rejects.toMatchObject({ code: "room_number_not_found" });
});

it("draws again while another room holds the number", async () => {
  const answers = [new RequestError("room_number_taken"), new RequestError("room_number_taken"), null];
  respondWith({
    set_assignment_room_number: () => {
      const refusal = answers.shift();
      if (refusal) throw refusal;
      return { lifetimeSeconds: LIFETIME_SECONDS };
    },
  });

  await roomNumber(ROOM);

  expect(rpc).toHaveBeenCalledTimes(3);
});

it("stops drawing when the server refuses for another reason", async () => {
  respondWith({
    set_assignment_room_number: () => {
      throw new RequestError("room_closed");
    },
  });

  await expect(roomNumber(ROOM)).rejects.toMatchObject({ code: "room_closed" });
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(readCredentials(ROOM).number).toBeUndefined();
});
