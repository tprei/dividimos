"use client";

import { useRouter } from "next/navigation";
import { forgetSharedImage } from "@/shared/device/shared-image";
import { Skeleton } from "@/shared/ui/skeleton";
import { ShareHeader } from "./share-header";

export function SharedImageSkeleton() {
  const router = useRouter();
  function leave() {
    void forgetSharedImage();
    router.replace("/app");
  }
  return (
    <>
      <ShareHeader title="O que você mandou?" onClose={leave} />
      <div role="status" aria-label="Carregando" className="space-y-5 px-4 pt-1 pb-6 compact:space-y-3">
        <Skeleton className="h-60 rounded-2xl compact:h-44" />
        <Skeleton className="h-28 rounded-2xl" />
      </div>
    </>
  );
}
