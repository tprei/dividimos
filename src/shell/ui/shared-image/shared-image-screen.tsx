"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useMe } from "@/people/ui/use-me";
import { haptics } from "@/shared/device/haptics";
import { forgetSharedImage } from "@/shared/device/shared-image";
import { useSharedImage } from "@/shared/device/use-shared-image";
import { EmptyState } from "@/shared/ui/empty-state";
import { ShareHeader } from "./share-header";
import { ShareQuestion } from "./share-question";
import { SharedImageSkeleton } from "./shared-image-skeleton";

/** Asks what the image another app shared is, and takes it to the bill. */
export function SharedImageScreen() {
  const router = useRouter();
  const me = useMe();
  const params = useSearchParams();
  // The worker says it when an image was shared and did not get here.
  const lost = params.get("lost") !== null;
  const shared = useSharedImage(!lost);
  const [broken, setBroken] = useState(false);

  const gone = shared.status === "gone" && !lost;
  useEffect(() => {
    if (gone) router.replace("/app");
  }, [gone, router]);

  function leave() {
    void forgetSharedImage();
    router.replace("/app");
  }

  if (lost || broken || shared.status === "unreadable") {
    return (
      <>
        <ShareHeader title="Imagem compartilhada" onClose={leave} />
        <EmptyState
          miniature="lupa"
          title={broken ? "Não deu pra abrir essa imagem" : "A imagem não chegou"}
          description={broken ? "Tire um print dela e mande o print." : "Mande de novo pelo app onde ela está."}
          actionLabel="Ir pro início"
          onAction={leave}
        />
      </>
    );
  }
  if (me === null || shared.status !== "open") return <SharedImageSkeleton />;

  return (
    <ShareQuestion
      url={shared.url}
      imageCount={Number(params.get("images") ?? 1)}
      onBroken={() => setBroken(true)}
      onBill={() => {
        haptics.selectionChanged();
        router.push("/app/bill/new?shared=true");
      }}
      onClose={leave}
    />
  );
}
