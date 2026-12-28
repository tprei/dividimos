import { afterEach, describe, expect, it, vi } from "vitest";
import { hasSeenRoomGuide, rememberRoomGuide } from "./room-guide-storage";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("room guide storage", () => {
  it("has seen nothing on a new phone", () => {
    expect(hasSeenRoomGuide("host")).toBe(false);
    expect(hasSeenRoomGuide("participant")).toBe(false);
  });

  it("still owes the host guide to someone who only saw the participant one", () => {
    rememberRoomGuide("participant");

    expect(localStorage.getItem("dividimos_room_guide_seen")).toBe("participant");
    expect(hasSeenRoomGuide("participant")).toBe(true);
    expect(hasSeenRoomGuide("host")).toBe(false);
  });

  it("counts the host guide for both roles and never downgrades it", () => {
    rememberRoomGuide("host");
    rememberRoomGuide("participant");

    expect(localStorage.getItem("dividimos_room_guide_seen")).toBe("host");
    expect(hasSeenRoomGuide("host")).toBe(true);
    expect(hasSeenRoomGuide("participant")).toBe(true);
  });

  it("treats blocked storage as seen", () => {
    vi.spyOn(localStorage, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });

    expect(hasSeenRoomGuide("host")).toBe(true);
    expect(() => rememberRoomGuide("host")).not.toThrow();
  });
});
