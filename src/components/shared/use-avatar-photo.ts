"use client";

import { useCallback, useEffect, useState } from "react";
import { readGroupPhoto } from "@/lib/sync/sealed-group-profile";

type PhotoState = "loading" | "loaded" | "cached" | "error";

export function useAvatarPhoto(url: string | null | undefined) {
  const [photoState, setPhotoState] = useState<PhotoState>("loading");
  const [previousUrl, setPreviousUrl] = useState(url);
  if (previousUrl !== url) {
    setPreviousUrl(url);
    setPhotoState("loading");
  }
  const attachPhoto = useCallback((image: HTMLImageElement | null) => {
    if (image?.complete && image.naturalWidth > 0) setPhotoState("cached");
  }, []);
  const handleLoad = useCallback(() => {
    setPhotoState((current) => current === "cached" ? current : "loaded");
  }, []);
  const handleError = useCallback(() => setPhotoState("error"), []);
  const photoClassName = photoState === "cached"
    ? "object-cover opacity-100"
    : `object-cover transition-opacity duration-150 motion-reduce:transition-none ${photoState === "loaded" ? "opacity-100" : "opacity-0"}`;

  return { photoState, photoClassName, attachPhoto, handleLoad, handleError };
}

type GroupPhotoEntry =
  | { key: string; status: "ready"; url: string }
  | { key: string; status: "unavailable" };

export type GroupPhotoState =
  | { status: "loading" }
  | { status: "ready"; url: string }
  | { status: "unavailable" };

export function useGroupPhotoUrl(
  groupId: string,
  photoId: string | null,
): GroupPhotoState {
  const key =
    photoId === null
      ? null
      : `${encodeURIComponent(groupId)}/${encodeURIComponent(photoId)}`;
  const [entry, setEntry] = useState<GroupPhotoEntry | null>(null);

  useEffect(() => {
    if (key === null || photoId === null) return;
    let cancelled = false;
    let objectUrl: string | null = null;

    void readGroupPhoto(groupId, photoId)
      .then((blob) => {
        if (cancelled) return;
        if (blob === null) {
          setEntry({ key, status: "unavailable" });
          return;
        }
        objectUrl = URL.createObjectURL(blob);
        setEntry({ key, status: "ready", url: objectUrl });
      })
      .catch(() => {
        if (cancelled) return;
        setEntry({ key, status: "unavailable" });
      });

    return () => {
      cancelled = true;
      if (objectUrl !== null) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [groupId, photoId, key]);

  if (key === null) return { status: "unavailable" };
  if (entry === null || entry.key !== key) return { status: "loading" };
  return entry.status === "ready"
    ? { status: "ready", url: entry.url }
    : { status: "unavailable" };
}
