import { respondWith, resetKeysTest } from "@/test/keys-test-support";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { roomLinkFragment } from "@/rooms/domain/room-fragment";
import { parseRoomWords, type RoomWords, roomWordsText } from "@/rooms/domain/room-words";
import { readCredentials, writeCredentials } from "@/rooms/infrastructure/room-credentials";
import { rpc } from "@/shared/backend/rpc";
import { toBase64Url } from "@/shared/kernel/bytes";
import { RequestError } from "@/shared/kernel/request-error";
import { findRoomByWords, replaceRoomWords, roomWords } from "./room-words";

const ROOM = "77777777-7777-4777-8777-777777777777";
const ROOM_KEY = new Uint8Array(32).fill(3);
const JOIN_TOKEN = `armj1_${"A".repeat(43)}`;
const NEW_JOIN_TOKEN = `armj1_${"B".repeat(43)}`;
const DAY_MS = 24 * 60 * 60 * 1000;

const taken = new Map<string, string>();

function argsOfLastCall(): Record<string, string> {
  return { ...(vi.mocked(rpc).mock.lastCall?.[1] as Record<string, string>) };
}

function serverWithWords(lastsMs = DAY_MS) {
  respondWith({
    set_assignment_room_words: () => {
      const { p_lookup = "", p_invite_ct = "" } = argsOfLastCall();
      if (taken.has(p_lookup)) throw new RequestError("room_words_taken");
      taken.clear();
      taken.set(p_lookup, p_invite_ct);
      return { expiresAt: new Date(Date.now() + lastsMs).toISOString() };
    },
    find_assignment_room_words: () => {
      return { inviteCt: taken.get(argsOfLastCall().p_lookup ?? "") ?? null };
    },
  });
}

function hostRoom(joinToken = JOIN_TOKEN) {
  writeCredentials(ROOM, { ...readCredentials(ROOM), joinToken, roomKey: toBase64Url(ROOM_KEY) });
}

function asTyped(words: RoomWords): RoomWords {
  const typed = parseRoomWords(roomWordsText(words).toUpperCase());
  if (typed === null) throw new Error("the words do not read back");
  return typed;
}

beforeEach(async () => {
  vi.stubGlobal("window", { localStorage });
  localStorage.clear();
  taken.clear();
  await resetKeysTest();
  serverWithWords();
  hostRoom();
});
afterEach(() => vi.unstubAllGlobals());

it("leads whoever types the words to the same link as the QR code", async () => {
  const words = await roomWords(ROOM);

  expect(await findRoomByWords(asTyped(words))).toBe(`/room/${ROOM}#${roomLinkFragment(JOIN_TOKEN, ROOM_KEY)}`);
});

it("opens the same room with the words the other way round", async () => {
  const { first, second } = await roomWords(ROOM);

  expect(await findRoomByWords({ first: second, second: first })).toContain(ROOM);
});

it("tells the server neither the words nor the invite", async () => {
  const words = await roomWords(ROOM);

  const sent = Object.values(argsOfLastCall()).join(" ");
  const known = [words.first, words.second, JOIN_TOKEN];
  for (const secret of known) expect(sent).not.toContain(Buffer.from(secret).toString("hex"));
  expect(sent).not.toContain(Buffer.from(ROOM_KEY).toString("hex"));
});

it("keeps the same words until the host asks for others", async () => {
  const words = await roomWords(ROOM);
  expect(await roomWords(ROOM)).toEqual(words);
  expect(rpc).toHaveBeenCalledTimes(1);

  await replaceRoomWords(ROOM);

  expect(rpc).toHaveBeenCalledTimes(2);
  await expect(findRoomByWords(words)).rejects.toMatchObject({ code: "room_words_not_found" });
});

it("chooses new words for a new link", async () => {
  await roomWords(ROOM);
  hostRoom(NEW_JOIN_TOKEN);

  const words = await roomWords(ROOM);

  expect(await findRoomByWords(words)).toBe(`/room/${ROOM}#${roomLinkFragment(NEW_JOIN_TOKEN, ROOM_KEY)}`);
});

it("does not hand out words that are about to stop working", async () => {
  serverWithWords(10 * 60 * 1000);
  await roomWords(ROOM);
  await roomWords(ROOM);

  expect(rpc).toHaveBeenCalledTimes(2);
});

it("draws again while another room holds the words", async () => {
  const answers = [new RequestError("room_words_taken"), new RequestError("room_words_taken"), null];
  respondWith({
    set_assignment_room_words: () => {
      const refusal = answers.shift();
      if (refusal) throw refusal;
      return { expiresAt: new Date(Date.now() + DAY_MS).toISOString() };
    },
  });

  await roomWords(ROOM);

  expect(rpc).toHaveBeenCalledTimes(3);
});

it("stops drawing when the server refuses for another reason", async () => {
  respondWith({
    set_assignment_room_words: () => {
      throw new RequestError("room_closed");
    },
  });

  await expect(roomWords(ROOM)).rejects.toMatchObject({ code: "room_closed" });
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(readCredentials(ROOM).words).toBeUndefined();
});
