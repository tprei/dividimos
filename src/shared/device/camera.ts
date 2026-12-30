import type { Photo } from "@capacitor/camera";
import { Capacitor } from "@capacitor/core";

/** How a capture attempt settled. Only `captured` carries a photo. */
export type PhotoOutcome =
  | { kind: "captured"; file: File }
  | { kind: "cancelled" }
  | { kind: "permission_denied" }
  | { kind: "error"; message: string };

export function isNativeCameraAvailable(): boolean {
  return Capacitor.isNativePlatform();
}

/**
 * On iOS the WebView's file input opens the system photo picker, which needs
 * no Photo Library permission, while @capacitor/camera asks for full library
 * access before it shows a picker.
 */
export function picksGalleryNatively(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() !== "ios";
}

const MAX_PHOTO_SIDE_PX = 2048;

/** Plugin messages for a user backing out, which is not a failure. */
const CANCEL_PATTERN = /cancel|cancell?ed|user cancelled photos app/i;

/** Plugin messages for a refused permission, which needs guidance. */
const DENIED_PATTERN = /permission|denied|not authorized|no access/i;

function classify(cause: unknown): PhotoOutcome {
  const message = cause instanceof Error ? cause.message : String(cause ?? "");
  if (CANCEL_PATTERN.test(message)) return { kind: "cancelled" };
  if (DENIED_PATTERN.test(message)) return { kind: "permission_denied" };
  return {
    kind: "error",
    message: message || "Não foi possível abrir a câmera.",
  };
}

const UNREADABLE: PhotoOutcome = { kind: "error", message: "A foto não pôde ser lida." };

/** Android gives the address of a file. The iPhone gives the photo itself, as a `data:` address. */
async function readPhoto({ webPath, dataUrl, format = "jpeg" }: Partial<Photo>): Promise<PhotoOutcome> {
  const address = webPath ?? dataUrl;
  if (!address) return UNREADABLE;
  try {
    const response = await fetch(address);
    if (!response.ok) return UNREADABLE;
    const file = new File([await response.blob()], `photo.${format}`, { type: `image/${format}` });
    return { kind: "captured", file };
  } catch (cause) {
    console.error("[camera] reading the photo failed:", cause);
    return UNREADABLE;
  }
}

async function capture(source: "camera" | "gallery"): Promise<PhotoOutcome> {
  let Camera, CameraResultType, CameraSource;
  try {
    ({ Camera, CameraResultType, CameraSource } = await import("@capacitor/camera"));
  } catch (cause) {
    return classify(cause);
  }

  try {
    const photo = await Camera.getPhoto({
      source: source === "camera" ? CameraSource.Camera : CameraSource.Photos,
      // WebKit does not let an https page fetch a file of the app.
      resultType: Capacitor.getPlatform() === "ios" ? CameraResultType.DataUrl : CameraResultType.Uri,
      quality: 90,
      width: MAX_PHOTO_SIDE_PX,
      height: MAX_PHOTO_SIDE_PX,
    });

    return await readPhoto(photo);
  } catch (cause) {
    return classify(cause);
  }
}

export function takeNativePhoto(): Promise<PhotoOutcome> {
  return capture("camera");
}

export function pickNativeGalleryPhoto(): Promise<PhotoOutcome> {
  return capture("gallery");
}
