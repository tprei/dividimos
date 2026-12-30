"use client";

import { MotionConfig } from "framer-motion";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useMe } from "@/people/ui/use-me";
import { haptics } from "@/shared/device/haptics";
import { forgetSharedImage } from "@/shared/device/shared-image";
import { useSharedImage } from "@/shared/device/use-shared-image";
import { springs } from "@/shared/ui/animations";
import { EmptyState } from "@/shared/ui/empty-state";
import { PixSidePage } from "./pix-side-page";
import { ShareHeader } from "./share-header";
import { ShareQuestion } from "./share-question";
import { SharedImageSkeleton } from "./shared-image-skeleton";
import { stepsBehind, useShareStep, type ShareStep } from "./use-share-step";

/** Asks what the image another app shared is, and takes it to the bill or to the payment. */
export function SharedImageScreen() {
  const router = useRouter();
  const me = useMe();
  const params = useSearchParams();
  const screenRef = useRef<HTMLDivElement>(null);
  const { step, openSide, swapSide, openSomeoneElse, back } = useShareStep(screenRef);
  // The worker says it when an image was shared and did not get here.
  const lost = params.get("lost") !== null;
  const shared = useSharedImage(!lost);
  const [broken, setBroken] = useState(false);
  const [left, setLeft] = useState<{ step: ShareStep } | null>(null);

  // The steps come out of the history first, so going back from home does not land on a comprovante that is gone.
  const atFirstStep = step === null;
  const leaving = left !== null || (shared.status === "gone" && !lost);
  useEffect(() => {
    if (!leaving) return;
    const behind = stepsBehind();
    if (!atFirstStep && behind > 0) window.history.go(-behind);
    else router.replace("/app");
  }, [leaving, atFirstStep, router]);

  function leave() {
    void forgetSharedImage();
    setLeft({ step });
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

  const shown = left === null ? step : left.step;
  return (
    <MotionConfig transition={springs.reveal}>
      <div ref={screenRef} className="h-full">
        {shown === null ? (
          <ShareQuestion
            url={shared.url}
            imageCount={Number(params.get("images") ?? 1)}
            onBroken={() => setBroken(true)}
            onBill={() => {
              haptics.selectionChanged();
              router.push("/app/bill/new?shared=true");
            }}
            onPix={(mode) => {
              haptics.selectionChanged();
              openSide(mode);
            }}
            onClose={leave}
          />
        ) : (
          <PixSidePage
            key={`${shown.mode}:${shown.someoneElse}`}
            {...shown}
            me={me}
            proofUrl={shared.url}
            onSwap={swapSide}
            onSomeoneElse={() => openSomeoneElse(shown.mode)}
            onBack={back}
            onRegistered={() => void forgetSharedImage()}
            onClose={leave}
          />
        )}
      </div>
    </MotionConfig>
  );
}
