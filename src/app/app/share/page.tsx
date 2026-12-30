"use client";

import { Suspense } from "react";
import { SharedImageScreen } from "@/shell/ui/shared-image/shared-image-screen";
import { SharedImageSkeleton } from "@/shell/ui/shared-image/shared-image-skeleton";

export default function SharePage() {
  return (
    <Suspense fallback={<SharedImageSkeleton />}>
      <SharedImageScreen />
    </Suspense>
  );
}
