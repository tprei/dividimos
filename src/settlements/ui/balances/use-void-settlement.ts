"use client";

import { useState } from "react";
import toast from "react-hot-toast";
import { voidSettlement } from "@/settlements/application/save-payment";
import { createWriteSlot, newVoidIntent, type VoidIntent } from "@/ledger/application/write-intent";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { haptics } from "@/shared/device/haptics";

type Payment = { groupId: string; settlementId: string | null };

/** Undoes one payment. Asking first is up to the caller, through `confirmOpen`. */
export function useVoidSettlement({ groupId, settlementId }: Payment) {
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [voidSlot] = useState(() => createWriteSlot<VoidIntent>());

  const undo = async () => {
    if (!settlementId || busy) return;
    setBusy(true);
    try {
      await voidSlot.run(
        `settlement:${settlementId}`,
        () => newVoidIntent({ groupId, settlementId }),
        voidSettlement,
      );
      toast.success("Pagamento desfeito");
      haptics.success();
      setConfirmOpen(false);
    } catch (error) {
      toast.error(requestErrorMessage(error));
      haptics.error();
    } finally {
      setBusy(false);
    }
  };

  return { busy, confirmOpen, setConfirmOpen, undo };
}
