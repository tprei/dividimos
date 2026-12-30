import { afterEach, describe, expect, it, vi } from "vitest";
import { pngFile, shareImage } from "@/test/shared-image";
import { forgetSharedImage, readSharedImage } from "./shared-image";

const MINUTE = 60_000;

describe("the shared image", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is read as many times as the screens need it", async () => {
    const device = shareImage(pngFile());

    const first = await readSharedImage();
    const again = await readSharedImage();

    expect(first?.type).toBe("image/png");
    expect(await again?.text()).toBe("image");
    expect(device.kept()).toBe(true);
  });

  it("leaves the device once it is done", async () => {
    const device = shareImage(pngFile());

    await forgetSharedImage();

    expect(device.kept()).toBe(false);
    expect(await readSharedImage()).toBeNull();
  });

  it("is still there after signing in and gone an hour later", async () => {
    shareImage(pngFile(), Date.now() - 59 * MINUTE);
    expect(await readSharedImage()).not.toBeNull();

    const device = shareImage(pngFile(), Date.now() - 60 * MINUTE);
    expect(await readSharedImage()).toBeNull();
    expect(device.kept()).toBe(false);
  });

  it("is not kept when nobody can tell when it came", async () => {
    const device = shareImage(pngFile(), Number.NaN);

    expect(await readSharedImage()).toBeNull();
    expect(device.kept()).toBe(false);
  });

  it("is nothing where the browser has no Cache Storage", async () => {
    expect(await readSharedImage()).toBeNull();
    await expect(forgetSharedImage()).resolves.toBeUndefined();
  });
});
