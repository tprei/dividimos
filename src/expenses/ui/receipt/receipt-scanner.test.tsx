import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { StrictMode } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { PhotoOutcome } from "@/shared/device/camera";
import { runBackHandlers } from "@/shared/device/back-handler";
import { __resetAiConsentForTests, grantAiConsent } from "@/expenses/infrastructure/ai-consent";
import { useAppStore } from "@/store/app-store";
import type { Me } from "@/people/domain/person";

const mockGetPlatform = vi.fn(() => "web");

const mockTakeNativePhoto = vi.fn();
const mockPickNativeGalleryPhoto = vi.fn();

vi.mock("@/shared/device/camera", () => ({
  isNativeCameraAvailable: () => mockGetPlatform() !== "web",
  picksGalleryNatively: () => mockGetPlatform() === "android",
  takeNativePhoto: () => mockTakeNativePhoto(),
  pickNativeGalleryPhoto: () => mockPickNativeGalleryPhoto(),
}));

const mockOpenAppSettings = vi.fn();

vi.mock("@/shared/device/app-settings", () => ({
  opensAppSettings: () => mockGetPlatform() === "ios",
  openAppSettings: () => mockOpenAppSettings(),
}));

const mockHapticsError = vi.fn();

vi.mock("@/shared/device/haptics", () => ({
  haptics: { success: vi.fn(), error: () => mockHapticsError() },
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn() }) }));

import { ReceiptScanner, type ReceiptScannerProps } from "./receipt-scanner";

function Scanner(props: Partial<ReceiptScannerProps>) {
  return (
    <ReceiptScanner
      reading={false}
      failure={null}
      onProcess={vi.fn()}
      onReset={vi.fn()}
      onTypeItems={vi.fn()}
      onBack={vi.fn()}
      {...props}
    />
  );
}

function createMockFile(name = "receipt.jpg", type = "image/jpeg"): File {
  return new File(["fake-image-data"], name, { type });
}

/** A MediaStream lookalike whose tracks record stop() calls. */
function createFakeStream(trackCount = 1): {
  stream: MediaStream;
  stops: Mock<() => void>[];
} {
  const stops: Mock<() => void>[] = [];
  const tracks = Array.from({ length: trackCount }, () => {
    const stop = vi.fn<() => void>();
    stops.push(stop);
    return { stop };
  });
  // happy-dom's srcObject setter requires a real MediaStream instance, so
  // the fake builds on it and shadows only the track accessors.
  const stream = new MediaStream();
  Object.defineProperty(stream, "getTracks", { value: () => tracks });
  Object.defineProperty(stream, "getVideoTracks", { value: () => tracks });
  Object.defineProperty(stream, "getAudioTracks", { value: () => [] });
  return { stream, stops };
}

type GetUserMedia = (constraints: MediaStreamConstraints) => Promise<MediaStream>;

function stubMediaDevices(getUserMedia: GetUserMedia): void {
  Object.defineProperty(window.navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia },
  });
}

function stubCanvasCapture(blob: Blob): void {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(
    (callback: BlobCallback) => {
      callback(blob);
    },
  );
}

function setVideoDimensions(
  video: HTMLVideoElement,
  width: number,
  height: number,
): void {
  Object.defineProperty(video, "videoWidth", { configurable: true, value: width });
  Object.defineProperty(video, "videoHeight", {
    configurable: true,
    value: height,
  });
}

async function flushMicrotasks(): Promise<void> {
  await act(async () => {});
}

// Stub object-URL helpers without replacing the URL constructor used by QR parsing.
const fakeUrl = "blob:http://localhost/fake-preview";
const originalUrlConstructor = globalThis.URL;
const originalMediaDevices = Object.getOwnPropertyDescriptor(
  window.navigator,
  "mediaDevices",
);
const originalVisibilityState = Object.getOwnPropertyDescriptor(
  document,
  "visibilityState",
);

beforeEach(() => {
  useAppStore.setState({ me: makeMe("user-a") });
  grantAiConsent("user-a");
  mockGetPlatform.mockReturnValue("web");
  mockTakeNativePhoto.mockReset();
  mockPickNativeGalleryPhoto.mockReset();
  mockHapticsError.mockReset();
  vi.stubGlobal(
    "URL",
    Object.assign(originalUrlConstructor, {
      createObjectURL: vi.fn(() => fakeUrl),
      revokeObjectURL: vi.fn(),
    }),
  );
});

afterEach(() => {
  __resetAiConsentForTests();
  useAppStore.setState({ me: null });
  vi.restoreAllMocks();
  if (originalMediaDevices) {
    Object.defineProperty(window.navigator, "mediaDevices", originalMediaDevices);
  } else {
    Reflect.deleteProperty(window.navigator, "mediaDevices");
  }
  if (originalVisibilityState) {
    Object.defineProperty(document, "visibilityState", originalVisibilityState);
  } else {
    Reflect.deleteProperty(document, "visibilityState");
  }
});

function makeMe(id: string): Me {
  return {
    id,
    email: `${id}@example.com`,
    handle: id,
    name: id,
    avatarUrl: null,
    isBot: false,
    onboarded: true,
    notificationPreferences: {},
  };
}

describe("ReceiptScanner", () => {
  describe("after selecting a file", () => {
    async function selectFile() {
      const onProcess = vi.fn();
      const user = userEvent.setup();
      stubMediaDevices(
        vi.fn<GetUserMedia>(() =>
          Promise.resolve(createFakeStream().stream),
        ),
      );
      const { container } = render(
        <Scanner onProcess={onProcess} onBack={vi.fn()} />,
      );

      const galleryInput = container.querySelector(
        'input[type="file"]',
      ) as HTMLInputElement;

      const mockFile = createMockFile();
      await user.upload(galleryInput, mockFile);

      return { onProcess, mockFile, container };
    }

    it("shows image preview after file selection", async () => {
      await selectFile();

      const img = screen.getByAltText("Foto da nota fiscal");
      expect(img).toBeInTheDocument();
      expect(img).toHaveAttribute("src", fakeUrl);
    });

    it("calls onProcess with the file when Processar is clicked", async () => {
      const { onProcess, mockFile } = await selectFile();
      const user = userEvent.setup();

      const processBtn = screen.getByText("Processar").closest("button")!;
      await user.click(processBtn);
      expect(onProcess).toHaveBeenCalledWith(mockFile);
    });

    it("reopens the camera when retaking after a gallery pick", async () => {
      const { stream } = createFakeStream();
      const getUserMedia = vi.fn<GetUserMedia>(() => Promise.resolve(stream));
      stubMediaDevices(getUserMedia);
      const { container } = render(
        <Scanner onProcess={vi.fn()} onBack={vi.fn()} />,
      );
      await flushMicrotasks();

      const galleryInput = container.querySelector(
        'input[type="file"]',
      ) as HTMLInputElement;
      await userEvent.upload(galleryInput, createMockFile());
      expect(screen.getByAltText("Foto da nota fiscal")).toBeInTheDocument();

      await userEvent.click(screen.getByText("Trocar foto"));
      await flushMicrotasks();

      expect(getUserMedia).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId("receipt-camera-video")).toBeInTheDocument();
    });

    it("returns to the camera and gallery choice when going back from the photo", async () => {
      const onBack = vi.fn();
      const user = userEvent.setup();
      stubMediaDevices(
        vi.fn<GetUserMedia>(() =>
          Promise.resolve(createFakeStream().stream),
        ),
      );
      const { container } = render(
        <Scanner onProcess={vi.fn()} onBack={onBack} />,
      );

      const galleryInput = container.querySelector(
        'input[type="file"]',
      ) as HTMLInputElement;
      await user.upload(galleryInput, createMockFile());

      await user.click(screen.getByRole("button", { name: "Voltar" }));
      await flushMicrotasks();

      expect(screen.queryByAltText("Foto da nota fiscal")).toBeNull();
      expect(await screen.findByText("Escolher da galeria")).toBeInTheDocument();
      expect(onBack).not.toHaveBeenCalled();

      await user.click(screen.getByRole("button", { name: "Voltar" }));
      expect(onBack).toHaveBeenCalledOnce();
    });

    it("revokes old object URL when clearing preview", async () => {
      await selectFile();
      const user = userEvent.setup();

      const changeBtn = screen.getByText("Trocar foto").closest("button")!;
      await user.click(changeBtn);

      expect(URL.revokeObjectURL).toHaveBeenCalledWith(fakeUrl);
    });

  });

  describe("after the photo is sent", () => {
    async function pickPhoto(props: Partial<ReceiptScannerProps>) {
      stubMediaDevices(vi.fn<GetUserMedia>(() => Promise.resolve(createFakeStream().stream)));
      const user = userEvent.setup();
      const { container, rerender } = render(<Scanner {...props} />);
      await user.upload(container.querySelector('input[type="file"]') as HTMLInputElement, createMockFile());
      return { user, rerender };
    }

    it("shows the reading alone, and going back only stops it", async () => {
      const onReset = vi.fn();
      const onBack = vi.fn();
      const { user, rerender } = await pickPhoto({ onReset, onBack });
      onReset.mockClear();
      rerender(<Scanner reading onReset={onReset} onBack={onBack} />);

      expect(await screen.findByRole("status", { name: "Lendo a nota" })).toBeInTheDocument();
      await waitFor(() => expect(screen.queryByRole("button", { name: "Processar" })).not.toBeInTheDocument());

      await user.click(screen.getByRole("button", { name: "Voltar" }));
      expect(onReset).toHaveBeenCalledOnce();
      expect(onBack).not.toHaveBeenCalled();
    });

    it("sends the same photo again when the photo was not the problem", async () => {
      const onProcess = vi.fn();
      const { user, rerender } = await pickPhoto({ onProcess });
      rerender(<Scanner onProcess={onProcess} failure={{ message: "Sem conexão.", photoIsTheProblem: false }} />);

      expect(await screen.findByRole("alert")).toHaveTextContent("Sem conexão.");
      await user.click(screen.getByRole("button", { name: "Tentar novamente" }));

      expect((onProcess.mock.calls[0][0] as File).name).toBe("receipt.jpg");
    });

    it("asks for another photo when this one cannot be read", async () => {
      const onTypeItems = vi.fn();
      const { user, rerender } = await pickPhoto({ onTypeItems });
      rerender(
        <Scanner onTypeItems={onTypeItems} failure={{ message: "Não encontramos itens.", photoIsTheProblem: true }} />,
      );

      expect(await screen.findByRole("button", { name: "Trocar foto" })).toBeEnabled();
      await waitFor(() => expect(screen.queryByRole("button", { name: "Processar" })).not.toBeInTheDocument());
      expect(screen.queryByRole("button", { name: "Tentar novamente" })).not.toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Digitar os itens" }));
      expect(onTypeItems).toHaveBeenCalledOnce();
    });
  });

  describe("camera-first entry (web)", () => {
    beforeEach(() => {
      mockGetPlatform.mockReturnValue("web");
    });

    it("never clicks a hidden file input when opened with the camera", async () => {
      const clickInput = vi
        .spyOn(HTMLInputElement.prototype, "click")
        .mockImplementation(() => {});
      const { stream } = createFakeStream();
      const getUserMedia = vi.fn<GetUserMedia>(() => Promise.resolve(stream));
      stubMediaDevices(getUserMedia);

      render(
        <Scanner onProcess={vi.fn()} onBack={vi.fn()} />,
      );
      await flushMicrotasks();

      expect(getUserMedia).toHaveBeenCalledOnce();
      expect(clickInput).not.toHaveBeenCalled();
      expect(screen.getByTestId("receipt-camera-video")).toBeInTheDocument();
    });


    it("enables the shutter on metadata and feeds the capture into Processar", async () => {
      const onProcess = vi.fn();
      const { stream, stops } = createFakeStream();
      stubMediaDevices(vi.fn<GetUserMedia>(() => Promise.resolve(stream)));
      stubCanvasCapture(new Blob(["fake-jpeg"], { type: "image/jpeg" }));
      const toBlob = vi
        .spyOn(HTMLCanvasElement.prototype, "toBlob")
        .mockImplementation((callback: BlobCallback) => {
          callback(new Blob(["fake-jpeg"], { type: "image/jpeg" }));
        });

      render(
        <Scanner onProcess={onProcess} onBack={vi.fn()} />,
      );
      await flushMicrotasks();

      const video = screen.getByTestId(
        "receipt-camera-video",
      ) as HTMLVideoElement;
      expect(screen.getByLabelText("Capturar foto")).toBeDisabled();

      setVideoDimensions(video, 640, 480);
      fireEvent(video, new Event("loadedmetadata"));

      const shutter = screen.getByLabelText("Capturar foto");
      expect(shutter).toBeEnabled();
      await userEvent.click(shutter);

      expect(toBlob).toHaveBeenCalledWith(
        expect.any(Function),
        "image/jpeg",
        0.92,
      );
      for (const stop of stops) {
        expect(stop).toHaveBeenCalledOnce();
      }
      expect(screen.getByAltText("Foto da nota fiscal")).toBeInTheDocument();

      await userEvent.click(screen.getByText("Processar"));
      expect(onProcess).toHaveBeenCalledOnce();
      const processedFile = onProcess.mock.calls[0]?.[0] as File | undefined;
      expect(processedFile?.type).toBe("image/jpeg");
      expect(processedFile?.name).toBe("nota-fiscal.jpg");
    });

    it("stops all tracks when a permission grant resolves after unmount", async () => {
      const { stream, stops } = createFakeStream(2);
      const deferred = Promise.withResolvers<MediaStream>();
      stubMediaDevices(vi.fn<GetUserMedia>(() => deferred.promise));

      const { unmount } = render(
        <Scanner onProcess={vi.fn()} onBack={vi.fn()} />,
      );
      unmount();

      await act(async () => {
        deferred.resolve(stream);
      });

      for (const stop of stops) {
        expect(stop).toHaveBeenCalledOnce();
      }
    });

    it("stops all tracks and leaves the scanner when the camera is closed", async () => {
      const { stream, stops } = createFakeStream(2);
      stubMediaDevices(vi.fn<GetUserMedia>(() => Promise.resolve(stream)));
      const onBack = vi.fn();

      render(<Scanner onProcess={vi.fn()} onBack={onBack} />);
      await flushMicrotasks();

      await userEvent.click(screen.getByText("Fechar"));
      await flushMicrotasks();

      for (const stop of stops) {
        expect(stop).toHaveBeenCalledOnce();
      }
      expect(onBack).toHaveBeenCalledOnce();
    });
    it("stops all tracks and leaves the scanner on hardware Back", async () => {
      const { stream, stops } = createFakeStream(2);
      stubMediaDevices(vi.fn<GetUserMedia>(() => Promise.resolve(stream)));
      const onBack = vi.fn();

      const { unmount } = render(<Scanner onBack={onBack} />);
      onBack.mockImplementation(() => unmount());
      await flushMicrotasks();

      expect(runBackHandlers()).toBe(true);
      await flushMicrotasks();

      for (const stop of stops) {
        expect(stop).toHaveBeenCalledOnce();
      }
      expect(onBack).toHaveBeenCalledOnce();
    });


    it("hands off to the gallery picker inside the same user gesture", async () => {
      const { stream, stops } = createFakeStream();
      stubMediaDevices(vi.fn<GetUserMedia>(() => Promise.resolve(stream)));
      const clickInput = vi
        .spyOn(HTMLInputElement.prototype, "click")
        .mockImplementation(() => {});
      const { container } = render(
        <Scanner onProcess={vi.fn()} onBack={vi.fn()} />,
      );
      await flushMicrotasks();

      await userEvent.click(screen.getByText("Galeria"));

      expect(clickInput).toHaveBeenCalledOnce();
      for (const stop of stops) {
        expect(stop).toHaveBeenCalledOnce();
      }
      expect(screen.queryByTestId("receipt-camera-video")).toBeNull();

      const galleryInput = container.querySelector(
        'input[type="file"]',
      ) as HTMLInputElement;
      await userEvent.upload(galleryInput, createMockFile());
      expect(screen.getByAltText("Foto da nota fiscal")).toBeInTheDocument();
    });

    it("stops all tracks when the document is hidden and never restarts alone", async () => {
      const { stream, stops } = createFakeStream();
      const getUserMedia = vi.fn<GetUserMedia>(() => Promise.resolve(stream));
      stubMediaDevices(getUserMedia);

      render(
        <Scanner onProcess={vi.fn()} onBack={vi.fn()} />,
      );
      await flushMicrotasks();

      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        value: "hidden",
      });
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
      });

      for (const stop of stops) {
        expect(stop).toHaveBeenCalledOnce();
      }
      expect(screen.getByRole("alert")).toHaveTextContent("pausada");

      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        value: "visible",
      });
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await flushMicrotasks();

      expect(getUserMedia).toHaveBeenCalledOnce();
    });

    it("offers retry, gallery and back when permission is denied", async () => {
      const denied = new Error("permission denied");
      denied.name = "NotAllowedError";
      const { stream } = createFakeStream();
      const getUserMedia = vi.fn<GetUserMedia>(() => Promise.reject(denied));
      getUserMedia.mockRejectedValueOnce(denied);
      getUserMedia.mockResolvedValueOnce(stream);
      stubMediaDevices(getUserMedia);

      render(
        <Scanner onProcess={vi.fn()} onBack={vi.fn()} />,
      );
      await flushMicrotasks();

      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent("Permita o acesso à câmera");
      expect(screen.getByText("Tentar novamente")).toBeInTheDocument();
      expect(screen.getByText("Galeria")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Voltar" })).toBeInTheDocument();
      expect(mockHapticsError).not.toHaveBeenCalled();

      await userEvent.click(screen.getByText("Tentar novamente"));
      await flushMicrotasks();

      expect(getUserMedia).toHaveBeenCalledTimes(2);
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.getByRole("button", { name: "Capturar foto" })).toBeDisabled();
    });

    it("leaves the scanner from the camera error card", async () => {
      const unavailable = new Error("getUserMedia indisponível");
      unavailable.name = "CameraUnavailableError";
      stubMediaDevices(vi.fn<GetUserMedia>(() => Promise.reject(unavailable)));
      const onBack = vi.fn();

      render(<Scanner onProcess={vi.fn()} onBack={onBack} />);
      await flushMicrotasks();

      expect(screen.getByRole("alert")).toHaveTextContent("https");

      await userEvent.click(screen.getByRole("button", { name: "Voltar" }));

      expect(onBack).toHaveBeenCalledOnce();
    });

    it("retakes with the camera after a camera capture", async () => {
      const { stream } = createFakeStream();
      const getUserMedia = vi.fn<GetUserMedia>(() => Promise.resolve(stream));
      stubMediaDevices(getUserMedia);
      stubCanvasCapture(new Blob(["fake-jpeg"], { type: "image/jpeg" }));

      render(
        <Scanner onProcess={vi.fn()} onBack={vi.fn()} />,
      );
      await flushMicrotasks();

      const video = screen.getByTestId(
        "receipt-camera-video",
      ) as HTMLVideoElement;
      setVideoDimensions(video, 640, 480);
      fireEvent(video, new Event("loadedmetadata"));
      await userEvent.click(screen.getByLabelText("Capturar foto"));
      expect(screen.getByAltText("Foto da nota fiscal")).toBeInTheDocument();

      await userEvent.click(screen.getByText("Trocar foto"));
      await flushMicrotasks();

      expect(getUserMedia).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId("receipt-camera-video")).toBeInTheDocument();
      expect(screen.getByLabelText("Capturar foto")).toBeDisabled();
    });
  });

  describe("camera-first entry (Android)", () => {
    beforeEach(() => {
      mockGetPlatform.mockReturnValue("android");
    });

    it("launches the native camera immediately and falls back to choices when cancelled", async () => {
      const onBack = vi.fn();
      const galleryPhoto = createMockFile("galeria.jpg");
      mockTakeNativePhoto
        .mockResolvedValueOnce({ kind: "cancelled" })
        .mockResolvedValueOnce({ kind: "cancelled" });
      mockPickNativeGalleryPhoto.mockResolvedValueOnce({
        kind: "captured",
        file: galleryPhoto,
      });

      render(<Scanner onProcess={vi.fn()} onBack={onBack} />);
      await flushMicrotasks();

      expect(mockTakeNativePhoto).toHaveBeenCalledOnce();
      expect(onBack).not.toHaveBeenCalled();
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.getByText("Tirar foto")).toBeInTheDocument();
      expect(screen.getByText("Escolher da galeria")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Voltar" })).toBeInTheDocument();

      await userEvent.click(screen.getByText("Tirar foto"));
      await flushMicrotasks();

      expect(mockTakeNativePhoto).toHaveBeenCalledTimes(2);
      expect(screen.getByText("Escolher da galeria")).toBeInTheDocument();

      await userEvent.click(screen.getByText("Escolher da galeria"));
      await flushMicrotasks();

      expect(mockPickNativeGalleryPhoto).toHaveBeenCalledOnce();
      expect(screen.getByAltText("Foto da nota fiscal")).toBeInTheDocument();
    });

    it("attaches to the same in-flight intent across a StrictMode replay", async () => {
      const captured = createMockFile();
      const deferred = Promise.withResolvers<PhotoOutcome>();
      mockTakeNativePhoto.mockReturnValue(deferred.promise);

      render(
        <Scanner onProcess={vi.fn()} onBack={vi.fn()} />,
        { wrapper: StrictMode },
      );
      await flushMicrotasks();

      expect(mockTakeNativePhoto).toHaveBeenCalledOnce();

      await act(async () => {
        deferred.resolve({ kind: "captured", file: captured });
      });

      expect(screen.getByAltText("Foto da nota fiscal")).toBeInTheDocument();
    });

    it("relaunches a fresh native intent when retaking", async () => {
      const first = createMockFile("primeira.jpg");
      const onBack = vi.fn();
      mockTakeNativePhoto
        .mockResolvedValueOnce({ kind: "captured", file: first })
        .mockResolvedValueOnce({ kind: "cancelled" });

      render(<Scanner onProcess={vi.fn()} onBack={onBack} />);
      await flushMicrotasks();

      expect(screen.getByAltText("Foto da nota fiscal")).toBeInTheDocument();

      await userEvent.click(screen.getByText("Trocar foto"));
      await flushMicrotasks();

      expect(mockTakeNativePhoto).toHaveBeenCalledTimes(2);
      expect(screen.queryByAltText("Foto da nota fiscal")).toBeNull();
      expect(screen.queryByRole("alert")).toBeNull();
      expect(onBack).not.toHaveBeenCalled();
      expect(screen.getByText("Tirar foto")).toBeInTheDocument();
    });
  });

  describe("camera-first entry (iOS)", () => {
    beforeEach(() => {
      mockGetPlatform.mockReturnValue("ios");
    });

    it("picks from the gallery through the system picker, without asking for Photo Library access", async () => {
      mockTakeNativePhoto.mockResolvedValue({ kind: "permission_denied" });
      const { container } = render(<Scanner onProcess={vi.fn()} onBack={vi.fn()} />);
      await flushMicrotasks();
      const galleryInput = container.querySelector('input[type="file"]') as HTMLInputElement;
      const openPicker = vi.spyOn(galleryInput, "click");

      await userEvent.click(screen.getByText("Escolher da galeria"));

      expect(openPicker).toHaveBeenCalledOnce();
      expect(mockPickNativeGalleryPhoto).not.toHaveBeenCalled();
    });

    it("sends a refused camera to the app's page in Ajustes", async () => {
      mockOpenAppSettings.mockClear();
      mockTakeNativePhoto.mockResolvedValue({ kind: "permission_denied" });
      render(<Scanner onProcess={vi.fn()} onBack={vi.fn()} />);
      await flushMicrotasks();

      expect(screen.getByRole("alert")).toHaveTextContent("Permita o acesso à câmera nos Ajustes.");
      await userEvent.click(screen.getByRole("button", { name: "Abrir Ajustes" }));

      expect(mockOpenAppSettings).toHaveBeenCalledOnce();
    });
  });
});

describe("ReceiptScanner AI consent", () => {
  it("renders manual entry instead of any capture surface without consent", async () => {
    __resetAiConsentForTests();
    const getUserMedia = vi.fn<GetUserMedia>(() =>
      Promise.resolve(createFakeStream().stream),
    );
    stubMediaDevices(getUserMedia);
    const onBack = vi.fn();
    const { container } = render(
      <Scanner onProcess={vi.fn()} onBack={onBack} />,
    );
    await flushMicrotasks();

    expect(
      screen.getByText("Permita o uso de IA antes de escanear uma nota."),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("receipt-camera-video")).not.toBeInTheDocument();
    expect(container.querySelector('input[type="file"]')).toBeNull();
    expect(getUserMedia).not.toHaveBeenCalled();

    await userEvent.click(
      screen.getByRole("button", { name: "Voltar e preencher manualmente" }),
    );
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("launches no native camera without consent", async () => {
    __resetAiConsentForTests();
    mockGetPlatform.mockReturnValue("android");
    render(<Scanner onProcess={vi.fn()} onBack={vi.fn()} />);
    await flushMicrotasks();

    expect(mockTakeNativePhoto).not.toHaveBeenCalled();
    expect(
      screen.getByText("Permita o uso de IA antes de escanear uma nota."),
    ).toBeInTheDocument();
  });
});
