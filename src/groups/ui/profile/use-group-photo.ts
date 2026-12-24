"use client";

import { useEffect, useState } from "react";
import { readGroupPhoto } from "@/groups/application/group-profile";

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
