import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startNewSession } from "@/shared/backend/session";
import { RequestError } from "@/shared/kernel/request-error";
import { disconnectDeviceKeepingPix } from "./disconnect-device";

const steps: string[] = [];
const { refreshOwnPixMock, disconnectDeviceMock, settleAccountKeysMock } = vi.hoisted(() => ({
  refreshOwnPixMock: vi.fn(),
  disconnectDeviceMock: vi.fn(),
  settleAccountKeysMock: vi.fn(),
}));

vi.mock("@/settlements/application/keep-pix-shared", () => ({ refreshOwnPix: refreshOwnPixMock }));
vi.mock("@/keys/application/connected-devices", () => ({ disconnectDevice: disconnectDeviceMock }));
vi.mock("@/keys/application/unlock-account", () => ({ settleAccountKeys: settleAccountKeysMock }));

beforeEach(() => {
  vi.resetAllMocks();
  startNewSession();
  steps.length = 0;
  refreshOwnPixMock.mockImplementation(async () => {
    steps.push("read the Pix key");
  });
  disconnectDeviceMock.mockImplementation(async (id: string) => {
    steps.push(`disconnect ${id}`);
  });
  settleAccountKeysMock.mockImplementation(async () => {
    steps.push("settle the account keys");
  });
});

afterEach(() => vi.useRealTimers());

describe("disconnectDeviceKeepingPix", () => {
  it("reads the Pix key right before the account keys change and again after", async () => {
    await disconnectDeviceKeepingPix("d-2");

    expect(steps).toEqual([
      "read the Pix key",
      "disconnect d-2",
      "settle the account keys",
      "read the Pix key",
    ]);
  });

  it("still disconnects the device when the Pix key cannot be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    refreshOwnPixMock.mockRejectedValue(new RequestError("pix_rate_limited"));

    await expect(disconnectDeviceKeepingPix("stolen")).resolves.toBeUndefined();

    expect(disconnectDeviceMock).toHaveBeenCalledExactlyOnceWith("stolen");
  });

  it("does not leave the device connected while a Pix read hangs", async () => {
    vi.useFakeTimers();
    refreshOwnPixMock.mockReturnValue(new Promise(() => {}));

    const done = disconnectDeviceKeepingPix("stolen");
    await vi.advanceTimersByTimeAsync(15_000);
    expect(disconnectDeviceMock).toHaveBeenCalledExactlyOnceWith("stolen");

    await vi.advanceTimersByTimeAsync(15_000);
    await expect(done).resolves.toBeUndefined();
  });

  it("reports why the disconnect failed even when the account keys stay unresolved", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    disconnectDeviceMock.mockRejectedValue(new RequestError("network"));
    settleAccountKeysMock.mockRejectedValue(new RequestError("unknown"));

    await expect(disconnectDeviceKeepingPix("d-2")).rejects.toMatchObject({ code: "network" });

    expect(refreshOwnPixMock).toHaveBeenCalledTimes(2);
  });

  it("settles the account keys and the Pix key when the answer to the disconnect is lost", async () => {
    disconnectDeviceMock.mockRejectedValue(new RequestError("network"));

    await expect(disconnectDeviceKeepingPix("d-2")).rejects.toMatchObject({ code: "network" });

    expect(steps).toEqual(["read the Pix key", "settle the account keys", "read the Pix key"]);
  });

  it("disconnects nothing when the session changed while the Pix key was read", async () => {
    refreshOwnPixMock.mockImplementationOnce(async () => {
      startNewSession();
    });

    await expect(disconnectDeviceKeepingPix("d-2")).rejects.toThrow();

    expect(disconnectDeviceMock).not.toHaveBeenCalled();
  });
});
