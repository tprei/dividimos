import { useEffect, useState } from "react";
import { readSharedImage } from "./shared-image";

/** A picture that only exists on this device, with an address the screen can show. */
export interface PhotoOnDevice {
  file: File;
  url: string;
}

export type SharedImage =
  | { status: "opening" }
  | ({ status: "open" } & PhotoOnDevice)
  | { status: "gone" }
  | { status: "unreadable" };

const GONE: SharedImage = { status: "gone" };

/** The image another app shared, for a screen that was opened for it. */
export function useSharedImage(expected = true): SharedImage {
  const [shared, setShared] = useState<SharedImage>({ status: "opening" });

  useEffect(() => {
    if (!expected) return;
    let current = true;
    let url: string | undefined;
    readSharedImage().then(
      (file) => {
        if (!current) return;
        if (file === null) {
          setShared(GONE);
          return;
        }
        url = URL.createObjectURL(file);
        setShared({ status: "open", file, url });
      },
      (error: unknown) => {
        console.error("[shared-image] reading it failed:", error);
        if (current) setShared({ status: "unreadable" });
      },
    );
    return () => {
      current = false;
      if (url !== undefined) URL.revokeObjectURL(url);
    };
  }, [expected]);

  return expected ? shared : GONE;
}
