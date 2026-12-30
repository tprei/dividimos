import { Capacitor } from "@capacitor/core";
import { sharedImagePlugin, type SharedImagePlugin } from "./native-shared-image";

/**
 * The image another app shared with this one. It stays on the device until the person says what it is, and `public/sw.js`
 * writes it under these same names.
 */
export const SHARED_IMAGE_CACHE = "dividimos-shared-image";
export const SHARED_IMAGE_ENTRY = "/app/share/image";
export const SHARED_AT_HEADER = "X-Shared-At";

/** Long enough to sign in or to check something in the bank's app, and gone soon after. */
const KEPT_FOR_MS = 60 * 60 * 1000;

interface WaitingImage {
  sharedAt: number;
  read: () => Promise<Blob>;
}

async function waitingInBrowser(): Promise<WaitingImage | undefined> {
  if (!("caches" in window)) return undefined;
  const kept = await window.caches.match(SHARED_IMAGE_ENTRY, { cacheName: SHARED_IMAGE_CACHE });
  if (kept === undefined) return undefined;
  return { sharedAt: Number(kept.headers.get(SHARED_AT_HEADER)), read: () => kept.blob() };
}

async function waitingInNativeApp(plugin: SharedImagePlugin): Promise<WaitingImage | undefined> {
  const { uri, sharedAt } = await plugin.read();
  if (uri === undefined || sharedAt === undefined) return undefined;
  return {
    sharedAt,
    read: async () => {
      const response = await fetch(Capacitor.convertFileSrc(uri));
      if (!response.ok) throw new Error(`the shared image answered with ${response.status}`);
      return response.blob();
    },
  };
}

async function waitingImage(): Promise<WaitingImage | undefined> {
  const plugin = sharedImagePlugin();
  const waiting = await (plugin === undefined ? waitingInBrowser() : waitingInNativeApp(plugin));
  if (waiting === undefined) return undefined;
  if (Date.now() - waiting.sharedAt < KEPT_FOR_MS) return waiting;
  await forgetSharedImage();
  return undefined;
}

/** Null when nothing was shared, or when it was used, closed or left for too long. */
export async function readSharedImage(): Promise<File | null> {
  const waiting = await waitingImage();
  if (waiting === undefined) return null;
  const image = await waiting.read();
  return new File([image], "imagem", { type: image.type });
}

/** An image nobody came back for goes the next time the app opens. */
export async function dropForgottenSharedImage(): Promise<void> {
  try {
    await waitingImage();
  } catch (error) {
    console.error("[shared-image] looking for a forgotten one failed:", error);
  }
}

/** Nobody waits for this. An image that could not be deleted still goes by itself when its hour is over. */
export async function forgetSharedImage(): Promise<void> {
  try {
    const plugin = sharedImagePlugin();
    if (plugin !== undefined) await plugin.forget();
    else if ("caches" in window) await window.caches.delete(SHARED_IMAGE_CACHE);
  } catch (error) {
    console.error("[shared-image] deleting it failed:", error);
  }
}
