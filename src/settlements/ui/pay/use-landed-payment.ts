"use client";

import { useEffect, useEffectEvent } from "react";
import { type LandedPayment, onMemberPaymentLanded } from "@/settlements/application/landed-payments";

export function useLandedPayment(onLanded: (payment: LandedPayment) => void): void {
  const handleLanded = useEffectEvent(onLanded);
  useEffect(() => onMemberPaymentLanded((payment) => handleLanded(payment)), []);
}
