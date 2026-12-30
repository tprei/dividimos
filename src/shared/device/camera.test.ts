import { beforeEach, describe, expect, it, vi } from "vitest";

const mockGetPlatform = vi.fn(() => "android");
const mockGetPhoto = vi.fn();

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    getPlatform: () => mockGetPlatform(),
    isNativePlatform: () => mockGetPlatform() !== "web",
  },
}));

vi.mock("@capacitor/camera", () => ({
  Camera: {
    getPhoto: (...args: unknown[]) => mockGetPhoto(...args),
  },
  CameraResultType: { Uri: "uri", DataUrl: "dataUrl" },
  CameraSource: { Camera: "CAMERA", Photos: "PHOTOS" },
}));

const fakeBlob = new Blob(["fake-image"], { type: "image/jpeg" });

beforeEach(() => {
  vi.clearAllMocks();
  mockGetPlatform.mockReturnValue("android");
  mockGetPhoto.mockResolvedValue({
    webPath: "capacitor://localhost/photo.jpeg",
    format: "jpeg",
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(() =>
      Promise.resolve({ ok: true, blob: () => Promise.resolve(fakeBlob) }),
    ),
  );
});

describe("takeNativePhoto", () => {
  it("returns a File from the camera", async () => {
    const { takeNativePhoto } = await import("./camera");
    const outcome = await takeNativePhoto();
    if (outcome.kind !== "captured") throw new Error(`expected a photo, got ${outcome.kind}`);
    const file = outcome.file;

    expect(file).toBeInstanceOf(File);
    expect(file.name).toBe("photo.jpeg");
    expect(file.type).toBe("image/jpeg");
    expect(mockGetPhoto).toHaveBeenCalledWith(
      expect.objectContaining({ source: "CAMERA", resultType: "uri", width: 2048, height: 2048 }),
    );
  });

  it("gets the photo itself on an iPhone, where the page cannot fetch a file of the app", async () => {
    vi.unstubAllGlobals();
    mockGetPlatform.mockReturnValue("ios");
    mockGetPhoto.mockResolvedValue({ dataUrl: `data:image/jpeg;base64,${btoa("nota")}`, format: "jpeg" });

    const { takeNativePhoto } = await import("./camera");
    const outcome = await takeNativePhoto();
    if (outcome.kind !== "captured") throw new Error(`expected a photo, got ${outcome.kind}`);

    expect(await outcome.file.text()).toBe("nota");
    expect(outcome.file.type).toBe("image/jpeg");
    expect(mockGetPhoto).toHaveBeenCalledWith(expect.objectContaining({ resultType: "dataUrl" }));
  });

  it("uses format from photo result", async () => {
    mockGetPhoto.mockResolvedValue({
      webPath: "capacitor://localhost/photo.png",
      format: "png",
    });

    const { takeNativePhoto } = await import("./camera");
    const outcome = await takeNativePhoto();
    if (outcome.kind !== "captured") throw new Error(`expected a photo, got ${outcome.kind}`);
    const file = outcome.file;

    expect(file.name).toBe("photo.png");
    expect(file.type).toBe("image/png");
  });

  it("defaults to jpeg when format is missing", async () => {
    mockGetPhoto.mockResolvedValue({
      webPath: "capacitor://localhost/photo",
    });

    const { takeNativePhoto } = await import("./camera");
    const outcome = await takeNativePhoto();
    if (outcome.kind !== "captured") throw new Error(`expected a photo, got ${outcome.kind}`);
    const file = outcome.file;

    expect(file.name).toBe("photo.jpeg");
    expect(file.type).toBe("image/jpeg");
  });
});

describe("pickNativeGalleryPhoto", () => {
  it("returns a File from the gallery", async () => {
    const { pickNativeGalleryPhoto } = await import("./camera");
    const outcome = await pickNativeGalleryPhoto();
    if (outcome.kind !== "captured") throw new Error(`expected a photo, got ${outcome.kind}`);
    const file = outcome.file;

    expect(file).toBeInstanceOf(File);
    expect(file.name).toBe("photo.jpeg");
    expect(mockGetPhoto).toHaveBeenCalledWith(
      expect.objectContaining({ source: "PHOTOS" }),
    );
  });

  it("calls getPhoto with Photos source", async () => {
    const { pickNativeGalleryPhoto } = await import("./camera");
    await pickNativeGalleryPhoto();

    expect(mockGetPhoto).toHaveBeenCalledWith(
      expect.objectContaining({ source: "PHOTOS" }),
    );
  });
});

describe("capture outcomes", () => {
  it("reports a user backing out as a cancellation", async () => {
    mockGetPhoto.mockRejectedValue(new Error("User cancelled photos app"));

    const { takeNativePhoto } = await import("./camera");
    expect((await takeNativePhoto()).kind).toBe("cancelled");
  });

  it("reports a refused permission as a denial, not a cancellation", async () => {
    mockGetPhoto.mockRejectedValue(new Error("User denied access to camera"));

    const { takeNativePhoto } = await import("./camera");
    // Swallowing this as a cancellation left the button looking broken.
    expect((await takeNativePhoto()).kind).toBe("permission_denied");
  });

  it("reports an unreadable photo instead of pretending it was cancelled", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve({ ok: false, blob: () => Promise.resolve(fakeBlob) })));

    const { takeNativePhoto } = await import("./camera");
    expect((await takeNativePhoto()).kind).toBe("error");
  });

  it("says in Portuguese that the photo was not read when the WebView refuses it", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new TypeError("Load failed"))));
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const { takeNativePhoto } = await import("./camera");
    expect(await takeNativePhoto()).toEqual({ kind: "error", message: "A foto não pôde ser lida." });
    expect(logged).toHaveBeenCalledOnce();
    logged.mockRestore();
  });

  it("reports a photo with no readable path as an error", async () => {
    mockGetPhoto.mockResolvedValue({ format: "jpeg" });

    const { takeNativePhoto } = await import("./camera");
    expect((await takeNativePhoto()).kind).toBe("error");
  });
});
