import { beforeEach, describe, expect, it, vi } from "vitest";
import { pickNativeGalleryPhoto, takeNativePhoto } from "./camera";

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
  mockGetPlatform.mockReturnValue("android");
  mockGetPhoto.mockResolvedValue({
    webPath: "capacitor://localhost/photo.jpeg",
    format: "jpeg",
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve({ ok: true, blob: () => Promise.resolve(fakeBlob) })),
  );
});

function captured(outcome: Awaited<ReturnType<typeof takeNativePhoto>>): File {
  if (outcome.kind !== "captured") throw new Error(`expected a photo, got ${outcome.kind}`);
  return outcome.file;
}

describe("takeNativePhoto", () => {
  it("returns a File from the camera", async () => {
    const file = captured(await takeNativePhoto());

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

    const file = captured(await takeNativePhoto());

    expect(await file.text()).toBe("nota");
    expect(file.type).toBe("image/jpeg");
    expect(mockGetPhoto).toHaveBeenCalledWith(expect.objectContaining({ resultType: "dataUrl" }));
  });

  it("uses format from photo result", async () => {
    mockGetPhoto.mockResolvedValue({
      webPath: "capacitor://localhost/photo.png",
      format: "png",
    });

    const file = captured(await takeNativePhoto());

    expect(file.name).toBe("photo.png");
    expect(file.type).toBe("image/png");
  });

  it("defaults to jpeg when format is missing", async () => {
    mockGetPhoto.mockResolvedValue({
      webPath: "capacitor://localhost/photo",
    });

    const file = captured(await takeNativePhoto());

    expect(file.name).toBe("photo.jpeg");
    expect(file.type).toBe("image/jpeg");
  });
});

describe("pickNativeGalleryPhoto", () => {
  it("returns a File from the gallery", async () => {
    const file = captured(await pickNativeGalleryPhoto());

    expect(file).toBeInstanceOf(File);
    expect(file.name).toBe("photo.jpeg");
    expect(mockGetPhoto).toHaveBeenCalledWith(expect.objectContaining({ source: "PHOTOS" }));
  });

  it("calls getPhoto with Photos source", async () => {
    await pickNativeGalleryPhoto();

    expect(mockGetPhoto).toHaveBeenCalledWith(expect.objectContaining({ source: "PHOTOS" }));
  });
});

describe("capture outcomes", () => {
  it("reports a user backing out as a cancellation", async () => {
    mockGetPhoto.mockRejectedValue(new Error("User cancelled photos app"));

    expect((await takeNativePhoto()).kind).toBe("cancelled");
  });

  it("reports a refused permission as a denial, not a cancellation", async () => {
    mockGetPhoto.mockRejectedValue(new Error("User denied access to camera"));

    // Swallowing this as a cancellation left the button looking broken.
    expect((await takeNativePhoto()).kind).toBe("permission_denied");
  });

  it("reports an unreadable photo instead of pretending it was cancelled", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve({ ok: false, blob: () => Promise.resolve(fakeBlob) })),
    );

    expect((await takeNativePhoto()).kind).toBe("error");
  });

  it("says in Portuguese that the photo was not read when the WebView refuses it", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new TypeError("Load failed"))),
    );
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);

    expect(await takeNativePhoto()).toEqual({ kind: "error", message: "A foto não pôde ser lida." });
    expect(logged).toHaveBeenCalledOnce();
    logged.mockRestore();
  });

  it("reports a photo with no readable path as an error", async () => {
    mockGetPhoto.mockResolvedValue({ format: "jpeg" });

    expect((await takeNativePhoto()).kind).toBe("error");
  });
});
