/**
 * The image another app shared with this one. It stays on the device until the person says what it is, and `public/sw.js`
 * writes it under these same names.
 */
export const SHARED_IMAGE_CACHE = "dividimos-shared-image";
export const SHARED_IMAGE_ENTRY = "/app/share/image";
export const SHARED_AT_HEADER = "X-Shared-At";

/** Long enough to sign in or to check something in the bank's app, and gone soon after. */
const KEPT_FOR_MS = 60 * 60 * 1000;

async function keptImage(): Promise<Response | undefined> {
  if (!("caches" in window)) return undefined;
  const kept = await window.caches.match(SHARED_IMAGE_ENTRY, { cacheName: SHARED_IMAGE_CACHE });
  if (kept === undefined) return undefined;
  const age = Date.now() - Number(kept.headers.get(SHARED_AT_HEADER));
  if (age < KEPT_FOR_MS) return kept;
  await forgetSharedImage();
  return undefined;
}

/** Null when nothing was shared, or when it was used, closed or left for too long. */
export async function readSharedImage(): Promise<File | null> {
  const kept = await keptImage();
  if (kept === undefined) return null;
  const image = await kept.blob();
  return new File([image], "imagem", { type: image.type });
}

/** An image nobody came back for goes the next time the app opens. */
export async function dropForgottenSharedImage(): Promise<void> {
  try {
    await keptImage();
  } catch (error) {
    console.error("[shared-image] looking for a forgotten one failed:", error);
  }
}

/** Nobody waits for this. An image that could not be deleted still goes by itself when its hour is over. */
export async function forgetSharedImage(): Promise<void> {
  if (!("caches" in window)) return;
  try {
    await window.caches.delete(SHARED_IMAGE_CACHE);
  } catch (error) {
    console.error("[shared-image] deleting it failed:", error);
  }
}
