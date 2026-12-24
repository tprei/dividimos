"use client";

import dynamic from "next/dynamic";
import { useState, type JSX } from "react";
import { useMe } from "@/people/ui/use-me";
import { selectVaultOwnPix } from "@/settlements/application/keep-pix-shared";
import { PixKeyDialog } from "@/settlements/ui/pix-key/pix-key-dialog";
import { haptics } from "@/shared/device/haptics";
import { ModalLoadingSkeleton } from "@/shared/ui/skeleton";
import { useAppStore } from "@/store/app-store";

const QuickChargeModal = dynamic(
  () => import("@/settlements/ui/charge/quick-charge-modal").then((module) => ({ default: module.QuickChargeModal })),
  { ssr: false, loading: () => <ModalLoadingSkeleton /> },
);

export interface QuickChargeStarter {
  start: () => void;
  /** Rendered where it outlives the button that starts it: the first charge replaces the empty list. */
  surfaces: JSX.Element;
}

export function useQuickChargeStarter(): QuickChargeStarter {
  const me = useMe();
  const ownPix = useAppStore(selectVaultOwnPix);
  const [anchor, setAnchor] = useState<HTMLDivElement | null>(null);
  const [step, setStep] = useState<"closed" | "pix-key" | "amount">("closed");

  return {
    start: () => {
      haptics.tap();
      setStep(ownPix.kind === "missing" || ownPix.kind === "invalid" ? "pix-key" : "amount");
    },
    surfaces: (
      <>
        <div ref={setAnchor} />
        {step === "amount" && <QuickChargeModal open anchor={anchor} onClose={() => setStep("closed")} />}
        {me && (
          <PixKeyDialog
            open={step === "pix-key"}
            onOpenChange={(open) => {
              if (!open) setStep((current) => (current === "pix-key" ? "closed" : current));
            }}
            me={me}
            description="Pra receber, você precisa de uma chave Pix."
            onSaved={() => setStep("amount")}
          />
        )}
      </>
    ),
  };
}
