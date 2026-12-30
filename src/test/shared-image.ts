import { vi } from "vitest";
import { SHARED_AT_HEADER, SHARED_IMAGE_CACHE, SHARED_IMAGE_ENTRY } from "@/shared/device/shared-image";

export interface SharedImageOnDevice {
  /** The image is still on the device. */
  kept: () => boolean;
}

/** Cache Storage holding what `public/sw.js` would have left there, or nothing. */
export function shareImage(image: File | null, sharedAt = Date.now()): SharedImageOnDevice {
  const caches = new Map<string, Map<string, Response>>();
  if (image !== null) {
    const headers = { "Content-Type": image.type, [SHARED_AT_HEADER]: String(sharedAt) };
    caches.set(SHARED_IMAGE_CACHE, new Map([[SHARED_IMAGE_ENTRY, new Response(image, { headers })]]));
  }
  vi.stubGlobal("caches", {
    match: (entry: string, { cacheName }: { cacheName: string }) =>
      Promise.resolve(caches.get(cacheName)?.get(entry)?.clone()),
    delete: (name: string) => Promise.resolve(caches.delete(name)),
  });
  return { kept: () => caches.has(SHARED_IMAGE_CACHE) };
}

export function pngFile(name = "pedido.png"): File {
  return new File(["image"], name, { type: "image/png" });
}
