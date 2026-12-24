"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { parseClaimQrCode } from "@/groups/domain/claim-link";
import { parseJoinQrCode } from "@/groups/domain/scanned-link";
import { parseRoomQrCode } from "@/rooms/domain/room-link";

type AuthMode = "choose" | "scan";
type FocusTarget = "back" | "invite";

export function useInviteScanner() {
  const router = useRouter();
  const [mode, setMode] = useState<AuthMode>("choose");
  const [scanPaused, setScanPaused] = useState(false);
  const inviteRef = useRef<HTMLButtonElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const pendingFocus = useRef<FocusTarget | null>(null);

  useEffect(() => {
    const target = pendingFocus.current;
    pendingFocus.current = null;
    if (target === "back") backRef.current?.focus({ preventScroll: true });
    if (target === "invite") inviteRef.current?.focus({ preventScroll: true });
  }, [mode]);

  const handleScanDecode = useCallback(
    (data: string) => {
      const room = parseRoomQrCode(data);
      if (room) {
        setScanPaused(true);
        router.push(room.url);
        return;
      }

      const claim = parseClaimQrCode(data);
      if (claim) {
        // Stop scanning on a recognized payload: a second decode of the same
        // frame would push the same route twice.
        setScanPaused(true);
        router.push(claim.url);
        return;
      }

      const join = parseJoinQrCode(data);
      if (join) {
        setScanPaused(true);
        router.push(join.url);
      }
    },
    [router],
  );

  const openScanner = () => {
    pendingFocus.current = "back";
    setMode("scan");
  };

  const closeScanner = () => {
    pendingFocus.current = "invite";
    setMode("choose");
  };

  return { mode, scanPaused, inviteRef, backRef, handleScanDecode, openScanner, closeScanner };
}
