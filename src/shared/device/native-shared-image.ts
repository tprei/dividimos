import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";

/** Only the store apps have it, and only the versions that shipped with it: `SharedImagePlugin.java` and `.swift`. */
export interface SharedImagePlugin {
  /** Empty when no image is waiting. The iPhone gives the image itself as a `data:` address. */
  read(): Promise<{ uri?: string; sharedAt?: number }>;
  forget(): Promise<void>;
  /** `sharedAt` is missing when an image was shared and this app may not read it. */
  addListener(event: "imageShared", listener: (image: { sharedAt?: number }) => void): Promise<PluginListenerHandle>;
}

let plugin: SharedImagePlugin | undefined;

export function sharedImagePlugin(): SharedImagePlugin | undefined {
  if (!Capacitor.isPluginAvailable("SharedImage")) return undefined;
  plugin ??= registerPlugin<SharedImagePlugin>("SharedImage");
  return plugin;
}

/** Also called for an image that opened the app, as soon as somebody listens. */
export function onImageShared(listener: (sharedAt: number | undefined) => void): void {
  sharedImagePlugin()
    ?.addListener("imageShared", ({ sharedAt }) => listener(sharedAt))
    .catch((error: unknown) => {
      console.error("[shared-image] listening for one failed:", error);
    });
}
