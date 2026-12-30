"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { SharedImageScreen } from "@/shell/ui/shared-image/shared-image-screen";
import { SharedImageSkeleton } from "@/shell/ui/shared-image/shared-image-skeleton";

function SharedImage() {
  // The store apps stay open while another image comes, and it takes the place of this one.
  const sharedAt = useSearchParams().get("at");
  return <SharedImageScreen key={sharedAt} />;
}

export default function SharePage() {
  return (
    <Suspense fallback={<SharedImageSkeleton />}>
      <SharedImage />
    </Suspense>
  );
}
