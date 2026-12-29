"use client";

import { useEffect, useRef, useState } from "react";
import { BANKS } from "@/settlements/domain/bank";
import { readChosenBank, rememberChosenBank } from "@/settlements/infrastructure/chosen-bank";
import type { BankOpening } from "./open-bank-action";

/** The person's bank, and whether they went to it with the copied code and came back. */
export function useBankOpening(userId: string | undefined): { bankOpening: BankOpening; resetOpened: () => void } {
  const [bank, setBank] = useState(() => (userId === undefined ? null : readChosenBank(userId)));
  const [opened, setOpened] = useState(false);
  const leaving = useRef(false);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== "visible" || !leaving.current) return;
      leaving.current = false;
      setOpened(true);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  return {
    bankOpening: {
      bank,
      opened,
      onChoose: (bankId) => {
        setBank(BANKS.find(({ id }) => id === bankId) ?? null);
        if (userId !== undefined) rememberChosenBank(userId, bankId);
      },
      onOpen: () => {
        leaving.current = true;
      },
    },
    resetOpened: () => {
      leaving.current = false;
      setOpened(false);
    },
  };
}
