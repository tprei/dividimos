"use client";

import { useEffect, useRef } from "react";
import type { Selection } from "@/groups/ui/profile/avatar-selection";

export function useAvatarPreview(selection: Selection): void {
  const previousPreview = useRef<string | null>(null);

  useEffect(() => {
    const currentPreview = selection.kind === "photo" ? selection.previewUrl : "";
    if (previousPreview.current !== null && previousPreview.current !== currentPreview) {
      URL.revokeObjectURL(previousPreview.current);
    }
    previousPreview.current = currentPreview === "" ? null : currentPreview;
    return () => {
      if (previousPreview.current === currentPreview && currentPreview !== "") {
        URL.revokeObjectURL(currentPreview);
        previousPreview.current = null;
      }
    };
  }, [selection]);

  useEffect(
    () => () => {
      if (previousPreview.current !== null) URL.revokeObjectURL(previousPreview.current);
    },
    [],
  );
}
