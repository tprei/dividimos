"use client";

import { useRef, useState } from "react";
import { createWriteSlot, newVoidIntent, type VoidIntent, type WriteSlot } from "@/ledger/application/write-intent";
import { voidSettlement } from "@/settlements/application/save-payment";
import type { RecordedPayment } from "@/settlements/domain/bill-deletion";
import { haptics } from "@/shared/device/haptics";
import { requestErrorMessage } from "@/shared/kernel/request-error";

interface PaymentUndo {
  payment: RecordedPayment;
  state: "undoing" | "undone" | "refused";
  message?: string;
}

interface UndoOutcome {
  onUndone: (expenseId: string) => void;
  onRefused: (expenseId: string, message: string) => void;
}

function oldestFirst(a: RecordedPayment, b: RecordedPayment): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return a.id < b.id ? -1 : 1;
}

/** Undoes a bill's payments one by one, each counting as undone only when the server kept it or the group dropped it. */
export function useUndoBillPayments({ onUndone, onRefused }: UndoOutcome) {
  const [undos, setUndos] = useState<ReadonlyMap<string, PaymentUndo>>(new Map());
  const slots = useRef(new Map<string, WriteSlot<VoidIntent>>());

  const put = (undo: PaymentUndo) => setUndos((current) => new Map(current).set(undo.payment.id, undo));

  const undo = async (groupId: string, payment: RecordedPayment) => {
    const slot = slots.current.get(payment.id) ?? createWriteSlot<VoidIntent>();
    slots.current.set(payment.id, slot);
    put({ payment, state: "undoing" });
    try {
      await slot.run(
        `settlement:${payment.id}`,
        () => newVoidIntent({ groupId, settlementId: payment.id }),
        voidSettlement,
      );
      put({ payment, state: "undone" });
      haptics.success();
      onUndone(payment.expenseId);
    } catch (error) {
      const message = requestErrorMessage(error);
      put({ payment, state: "refused", message });
      haptics.error();
      onRefused(payment.expenseId, message);
    }
  };

  const forgetSettled = () => {
    setUndos((current) => new Map([...current].filter(([, { state }]) => state === "undoing")));
  };

  const withUndos = (listed: readonly RecordedPayment[], expenseId: string): RecordedPayment[] => {
    const listedIds = new Set(listed.map(({ id }) => id));
    const gone = [...undos.values()].filter(
      ({ payment }) => payment.expenseId === expenseId && !listedIds.has(payment.id),
    );
    return [
      ...listed.map((payment): RecordedPayment => {
        const own = undos.get(payment.id)?.state;
        return own === undefined || own === "refused" ? payment : { ...payment, state: own };
      }),
      ...gone.map(({ payment, state }): RecordedPayment => ({
        ...payment,
        state: state === "undoing" ? state : "undone",
      })),
    ].sort(oldestFirst);
  };

  const refusalAmong = (listed: readonly RecordedPayment[]): string | null => {
    const refused = listed.find(({ id, state }) => state === "counted" && undos.get(id)?.state === "refused");
    return refused === undefined ? null : (undos.get(refused.id)?.message ?? null);
  };

  return { undo, forgetSettled, withUndos, refusalAmong };
}
