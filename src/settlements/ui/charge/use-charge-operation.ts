"use client";

import { useCallback, useLayoutEffect, useRef } from "react";
import toast from "react-hot-toast";
import { cancelCharge, confirmCharge, recordCharge } from "@/settlements/application/charge-someone";
import type { Charge } from "@/settlements/domain/charge";
import { currentSession, type Session } from "@/shared/backend/session";

export type ChargeRequest = { id: string; amountCents: number; description: string | null };

export type ChargeOperation = ChargeRequest & {
  session: Session;
  controller: AbortController;
  chargeId: string | null;
  cancellationRequested: boolean;
  confirmationStarted: boolean;
  confirmed: boolean;
  abandoned: boolean;
};

/**
 * One charge at a time. Starting another, going back or closing abandons the
 * current one, and an abandoned charge that reached the server is cancelled
 * there, unless its payment was already being confirmed.
 */
export function useChargeOperation(setError: (message: string) => void) {
  const activeRef = useRef(true);
  const currentRef = useRef<ChargeOperation | null>(null);

  const cancelIfAbandoned = useCallback(
    (operation: ChargeOperation) => {
      const { abandoned, cancellationRequested, chargeId, confirmationStarted, confirmed, session } = operation;
      if (!abandoned || chargeId === null) return;
      if (cancellationRequested || confirmationStarted || confirmed || !session.isCurrent()) return;
      operation.cancellationRequested = true;
      void cancelCharge(chargeId).catch(() => {
        if (!activeRef.current) return;
        const message = "Não foi possível cancelar a cobrança. Tente novamente.";
        setError(message);
        toast.error(message);
      });
    },
    [setError],
  );

  const abandon = useCallback(() => {
    const operation = currentRef.current;
    currentRef.current = null;
    if (!operation) return;
    operation.abandoned = true;
    operation.controller.abort();
    cancelIfAbandoned(operation);
  }, [cancelIfAbandoned]);

  useLayoutEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
      abandon();
    };
  }, [abandon]);

  function begin(request: ChargeRequest): ChargeOperation {
    abandon();
    const operation: ChargeOperation = {
      ...request,
      session: currentSession(),
      controller: new AbortController(),
      chargeId: null,
      cancellationRequested: false,
      confirmationStarted: false,
      confirmed: false,
      abandoned: false,
    };
    currentRef.current = operation;
    return operation;
  }

  async function record(operation: ChargeOperation): Promise<Charge> {
    const { id, amountCents, description } = operation;
    const charge = await recordCharge({ id, amountCents, description });
    operation.chargeId = charge.id;
    cancelIfAbandoned(operation);
    return charge;
  }

  /** Until the server answers, an abandoned charge is not cancelled: the payment may already be in. */
  async function confirm(operation: ChargeOperation, chargeId: string): Promise<Charge> {
    operation.confirmationStarted = true;
    try {
      const charge = await confirmCharge(chargeId);
      operation.confirmed = true;
      return charge;
    } catch (error) {
      operation.confirmationStarted = false;
      cancelIfAbandoned(operation);
      throw error;
    }
  }

  function isCurrent(operation: ChargeOperation): boolean {
    return activeRef.current && currentRef.current === operation && operation.session.isCurrent();
  }

  return { currentRef, begin, record, confirm, abandon, isCurrent };
}
