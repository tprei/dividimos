"use client";

import { useRouter } from "next/navigation";
import { forgetSharedImage } from "@/shared/device/shared-image";
import { SectionCard } from "@/shared/ui/section-card";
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
        <div className="flex h-5 items-center justify-center">
          <Skeleton className="h-3 w-6" />
        </div>
        <SectionCard>
          <div className="flex h-12 items-center justify-center border-b border-dashed border-border">
            <Skeleton className="h-4 w-56" />
          </div>
          <div className="grid h-46 grid-cols-2 gap-px p-4">
            <div className="flex flex-col justify-end gap-2">
              <Skeleton className="h-5 w-20" />
              <Skeleton className="h-4 w-24" />
            </div>
            <div className="flex flex-col items-end justify-end gap-2">
              <Skeleton className="h-5 w-24" />
              <Skeleton className="h-4 w-28" />
            </div>
          </div>
        </SectionCard>
      </div>
    </>
  );
}
