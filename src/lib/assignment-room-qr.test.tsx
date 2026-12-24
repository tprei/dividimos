import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildAssignmentRoomUrl,
  parseAssignmentRoomQrCode,
} from "./assignment-room-qr";

const ROOM_ID = "123e4567-e89b-42d3-a456-426614174000";
const JOIN_TOKEN = `armj1_${"a".repeat(43)}`;
const FRAGMENT = `${JOIN_TOKEN}~${"A".repeat(43)}`;
const PATH = `/room/${ROOM_ID}#${FRAGMENT}`;

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("parseAssignmentRoomQrCode", () => {
  it("accepts canonical production and relative fragment URLs", () => {
    expect(
      parseAssignmentRoomQrCode(`https://www.dividimos.ai${PATH}`)
    ).toEqual({
      roomId: ROOM_ID,
      fragment: FRAGMENT,
      url: PATH,
    });
    expect(parseAssignmentRoomQrCode(PATH)).toEqual({
      roomId: ROOM_ID,
      fragment: FRAGMENT,
      url: PATH,
    });
  });

  it("accepts loopback origins with explicit ports outside production", () => {
    expect(parseAssignmentRoomQrCode(`http://localhost:3000${PATH}`)).toEqual({
      roomId: ROOM_ID,
      fragment: FRAGMENT,
      url: PATH,
    });
    expect(parseAssignmentRoomQrCode(`http://127.0.0.1:3000${PATH}`)).toEqual({
      roomId: ROOM_ID,
      fragment: FRAGMENT,
      url: PATH,
    });
  });

  it("normalizes an uppercase canonical UUID", () => {
    const upper = ROOM_ID.toUpperCase();
    expect(parseAssignmentRoomQrCode(`/room/${upper}#${FRAGMENT}`)).toEqual({
      roomId: ROOM_ID,
      fragment: FRAGMENT,
      url: PATH,
    });
  });

  it.each([
    `https://evil.example/room/${ROOM_ID}#${FRAGMENT}`,
    `http://localhost/room/${ROOM_ID}#${FRAGMENT}`,
    `https://user:pass@www.dividimos.ai/room/${ROOM_ID}#${FRAGMENT}`,
    `/room/${ROOM_ID}/extra#${FRAGMENT}`,
    `/rooms/${ROOM_ID}#${FRAGMENT}`,
    `/room/not-a-uuid#${FRAGMENT}`,
    `/room/00000000-0000-0000-0000-000000000000#${FRAGMENT}`,
    `/room/${ROOM_ID}?token=${FRAGMENT}`,
    `/room/${ROOM_ID}?x=1#${FRAGMENT}`,
    `/room/${ROOM_ID}/${FRAGMENT}`,
    `/room/${ROOM_ID}#${JOIN_TOKEN}`,
    `/room/${ROOM_ID}#${JOIN_TOKEN}~short`,
    `/room/${ROOM_ID}##${JOIN_TOKEN}~${"A".repeat(43)}`,
    `/room/${ROOM_ID}#armj1_short~${"A".repeat(43)}`,
    `/room/${ROOM_ID}#armj1_${"+".repeat(43)}~${"A".repeat(43)}`,
    `/room/${ROOM_ID}`,
    FRAGMENT,
    "not a url",
  ])("rejects malformed or unsafe input %s", (value) => {
    expect(parseAssignmentRoomQrCode(value)).toBeNull();
  });

  it.each([
    ` ${PATH}`,
    `${PATH} `,
    `${PATH}\n`,
    `/room/${ROOM_ID}#armj1_${"a".repeat(42)}\u00a0`,
  ])("rejects any raw whitespace %s", (value) => {
    expect(parseAssignmentRoomQrCode(value)).toBeNull();
  });

  it("rejects loopback origins in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(
      parseAssignmentRoomQrCode(`http://localhost:3000${PATH}`)
    ).toBeNull();
  });
});

describe("buildAssignmentRoomUrl", () => {
  it("uses the production origin in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(buildAssignmentRoomUrl(ROOM_ID, FRAGMENT)).toBe(
      `https://www.dividimos.ai${PATH}`
    );
  });

  it("uses the current origin outside production", () => {
    expect(buildAssignmentRoomUrl(ROOM_ID, FRAGMENT)).toBe(
      `${window.location.origin}${PATH}`
    );
  });

  it("fails closed for malformed room IDs and tokens", () => {
    expect(() => buildAssignmentRoomUrl("not-a-uuid", FRAGMENT)).toThrow(
      "Invalid assignment room URL input"
    );
    expect(() => buildAssignmentRoomUrl(ROOM_ID, JOIN_TOKEN)).toThrow(
      "Invalid assignment room URL input"
    );
  });
});
