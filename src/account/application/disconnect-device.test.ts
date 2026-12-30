import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startNewSession } from "@/shared/backend/session";
import { RequestError } from "@/shared/kernel/request-error";
import { disconnectDeviceKeepingPixAndRooms } from "./disconnect-device";

const steps: string[] = [];
const {
  refreshOwnPixMock,
  keepHostedRoomKeysMock,
  resealHostedRoomKeysMock,
  disconnectDeviceMock,
  settleAccountKeysMock,
} = vi.hoisted(() => ({
  refreshOwnPixMock: vi.fn(),
  keepHostedRoomKeysMock: vi.fn(),
  resealHostedRoomKeysMock: vi.fn(),
  disconnectDeviceMock: vi.fn(),
  settleAccountKeysMock: vi.fn(),
}));

vi.mock("@/settlements/application/keep-pix-shared", () => ({ refreshOwnPix: refreshOwnPixMock }));
vi.mock("@/rooms/application/keep-hosted-room-keys", () => ({
  keepHostedRoomKeys: keepHostedRoomKeysMock,
  resealHostedRoomKeys: resealHostedRoomKeysMock,
}));
vi.mock("@/keys/application/connected-devices", () => ({ disconnectDevice: disconnectDeviceMock }));
vi.mock("@/keys/application/unlock-account", () => ({ settleAccountKeys: settleAccountKeysMock }));

beforeEach(() => {
  vi.resetAllMocks();
  startNewSession();
  steps.length = 0;
  refreshOwnPixMock.mockImplementation(async () => {
    steps.push("read the Pix key");
  });
  keepHostedRoomKeysMock.mockImplementation(async () => {
    steps.push("keep the room keys");
  });
  resealHostedRoomKeysMock.mockImplementation(async () => {
    steps.push("seal the room keys again");
  });
  disconnectDeviceMock.mockImplementation(async (id: string) => {
    steps.push(`disconnect ${id}`);
  });
  settleAccountKeysMock.mockImplementation(async () => {
    steps.push("settle the account keys");
  });
});

afterEach(() => vi.useRealTimers());

describe("disconnectDeviceKeepingPixAndRooms", () => {
  it("reads the Pix key and keeps the room keys before the account keys change, and seals them all again after", async () => {
    await disconnectDeviceKeepingPixAndRooms("d-2");

    expect(steps).toEqual([
      "read the Pix key",
      "keep the room keys",
      "disconnect d-2",
      "settle the account keys",
      "read the Pix key",
      "seal the room keys again",
    ]);
  });

  it("still disconnects the device when the Pix key cannot be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    refreshOwnPixMock.mockRejectedValue(new RequestError("pix_rate_limited"));

    await expect(disconnectDeviceKeepingPixAndRooms("stolen")).resolves.toBeUndefined();

    expect(disconnectDeviceMock).toHaveBeenCalledExactlyOnceWith("stolen");
  });

  it("waits for the room keys before the account keys change", async () => {
    vi.useFakeTimers();
    const kept = Promise.withResolvers<void>();
    keepHostedRoomKeysMock.mockReturnValue(kept.promise);

    const done = disconnectDeviceKeepingPixAndRooms("d-2");
    await vi.advanceTimersByTimeAsync(14_000);
    expect(disconnectDeviceMock).not.toHaveBeenCalled();

    kept.resolve();
    await done;
    expect(disconnectDeviceMock).toHaveBeenCalledExactlyOnceWith("d-2");
  });

  it("does not leave the device connected while a read of the room keys hangs", async () => {
    vi.useFakeTimers();
    keepHostedRoomKeysMock.mockReturnValue(new Promise(() => {}));

    const done = disconnectDeviceKeepingPixAndRooms("stolen");
    await vi.advanceTimersByTimeAsync(15_000);

    expect(disconnectDeviceMock).toHaveBeenCalledExactlyOnceWith("stolen");
    await expect(done).resolves.toBeUndefined();
  });

  it("does not leave the device connected while a Pix read hangs", async () => {
    vi.useFakeTimers();
    refreshOwnPixMock.mockReturnValue(new Promise(() => {}));

    const done = disconnectDeviceKeepingPixAndRooms("stolen");
    await vi.advanceTimersByTimeAsync(15_000);
    expect(disconnectDeviceMock).toHaveBeenCalledExactlyOnceWith("stolen");

    await vi.advanceTimersByTimeAsync(15_000);
    await expect(done).resolves.toBeUndefined();
  });

  it("does not stay on screen while sealing the room keys again hangs", async () => {
    vi.useFakeTimers();
    resealHostedRoomKeysMock.mockReturnValue(new Promise(() => {}));

    const done = disconnectDeviceKeepingPixAndRooms("d-2");
    await vi.advanceTimersByTimeAsync(15_000);
    await expect(done).resolves.toBeUndefined();
  });

  it("reports why the disconnect failed even when the account keys stay unresolved", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    disconnectDeviceMock.mockRejectedValue(new RequestError("network"));
    settleAccountKeysMock.mockRejectedValue(new RequestError("unknown"));

    await expect(disconnectDeviceKeepingPixAndRooms("d-2")).rejects.toMatchObject({ code: "network" });

    expect(refreshOwnPixMock).toHaveBeenCalledTimes(2);
  });

  it("settles the account keys and the Pix key when the answer to the disconnect is lost", async () => {
    disconnectDeviceMock.mockRejectedValue(new RequestError("network"));

    await expect(disconnectDeviceKeepingPixAndRooms("d-2")).rejects.toMatchObject({ code: "network" });

    expect(steps).toEqual([
      "read the Pix key",
      "keep the room keys",
      "settle the account keys",
      "read the Pix key",
      "seal the room keys again",
    ]);
  });

  it("disconnects nothing when the session changed while the Pix key was read", async () => {
    refreshOwnPixMock.mockImplementationOnce(async () => {
      startNewSession();
    });

    await expect(disconnectDeviceKeepingPixAndRooms("d-2")).rejects.toThrow();

    expect(disconnectDeviceMock).not.toHaveBeenCalled();
  });
});
