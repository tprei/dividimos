"use client";

import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useEffect, useRef, type RefObject } from "react";
import { SuccessPanel } from "@/settlements/ui/success-panel";
import { useClientOnly } from "@/shared/device/use-client-only";
import { fade, popIn } from "@/shared/ui/animations";
import { preloadMiniature } from "@/shared/ui/miniature";
import { Popover, PopoverContent, type PopoverContentProps } from "@/shared/ui/popover";
import { ChargeForm } from "./charge-form";
import { ChargeQr } from "./charge-qr";
import { ChargeSuccess } from "./charge-success";
import type { ChargeRequest } from "./use-charge-operation";
import { useQuickCharge } from "./use-quick-charge";

// The QR phase is taller than the amount form. Letting Base UI flip would move
// the surface to the other side of the button the moment the code appears, so
// the side stays fixed and overflow is absorbed by shifting instead.
const PINNED_SIDE: PopoverContentProps["collisionAvoidance"] = {
  side: "shift",
  align: "shift",
  fallbackAxisSide: "none",
};

// From md up the quick actions become a column at the top right of Home, with
// no room above but plenty to their left.
const WIDE_LAYOUT_QUERY = "(min-width: 48rem)";

interface QuickChargeModalProps {
  open: boolean;
  onClose: () => void;
  onChargeConfirmed?: () => void;
  /** Control the form is positioned against. */
  anchor: HTMLElement | null;
}

export function QuickChargeModal({ open, ...props }: QuickChargeModalProps) {
  const failedRecordRef = useRef<ChargeRequest | null>(null);
  return open ? <OpenQuickChargeModal {...props} failedRecordRef={failedRecordRef} /> : null;
}

function OpenQuickChargeModal({
  onClose,
  onChargeConfirmed,
  anchor,
  failedRecordRef,
}: Omit<QuickChargeModalProps, "open"> & { failedRecordRef: RefObject<ChargeRequest | null> }) {
  useEffect(() => preloadMiniature("cofrinho"), []);
  const charge = useQuickCharge({ failedRecordRef, onClose, onChargeConfirmed });
  const reducedMotion = useReducedMotion();
  const wideLayout = useClientOnly(() => window.matchMedia(WIDE_LAYOUT_QUERY).matches);
  const phaseMotion = {
    variants: reducedMotion ? fade : popIn,
    initial: "hidden",
    animate: "visible",
    exit: "exit",
  };

  return (
    <Popover
      open
      dismissable={!charge.isConfirming}
      onOpenChange={(next) => {
        if (!next) void charge.dismiss();
      }}
    >
      <PopoverContent
        anchor={anchor}
        side={wideLayout ? "inline-start" : "bottom"}
        align="start"
        collisionAvoidance={PINNED_SIDE}
        data-testid="quick-charge-modal"
      >
        <AnimatePresence mode="wait" initial={false}>
          {charge.phase === "success" ? (
            <SuccessPanel
              key="success"
              variants={phaseMotion.variants}
              onClose={charge.close}
              className="relative flex flex-col items-center py-6"
            >
              <ChargeSuccess amountCents={charge.confirmedAmount} onClose={charge.close} />
            </SuccessPanel>
          ) : charge.phase === "qr" ? (
            <motion.div key="qr" {...phaseMotion} className="flex flex-col gap-3">
              <ChargeQr charge={charge} />
            </motion.div>
          ) : (
            <motion.div key="input" {...phaseMotion}>
              <ChargeForm charge={charge} />
            </motion.div>
          )}
        </AnimatePresence>
        {charge.confirmation}
      </PopoverContent>
    </Popover>
  );
}
