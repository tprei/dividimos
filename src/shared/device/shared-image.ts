/**
 * The image another app shared with this one. It stays on the device until the person says what it is, and `public/sw.js`
 * writes it under these same names.
 */
export const SHARED_IMAGE_CACHE = "dividimos-shared-image";
export const SHARED_IMAGE_ENTRY = "/app/share/image";
export const SHARED_AT_HEADER = "X-Shared-At";

/** Long enough to sign in or to check something in the bank's app, and gone soon after. */
const KEPT_FOR_MS = 60 * 60 * 1000;

/** Null when nothing was shared, or when it was used, closed or left for too long. */
export async function readSharedImage(): Promise<File | null> {
  if (!("caches" in window)) return null;
  const kept = await window.caches.match(SHARED_IMAGE_ENTRY, { cacheName: SHARED_IMAGE_CACHE });
  if (kept === undefined) return null;
  const age = Date.now() - Number(kept.headers.get(SHARED_AT_HEADER));
  if (!(age < KEPT_FOR_MS)) {
    await forgetSharedImage();
    return null;
  }
  const image = await kept.blob();
  return new File([image], "imagem", { type: image.type });
}

export async function forgetSharedImage(): Promise<void> {
  if (!("caches" in window)) return;
  await window.caches.delete(SHARED_IMAGE_CACHE);
}
