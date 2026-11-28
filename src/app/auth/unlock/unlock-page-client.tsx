"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  UnlockAccountsScreen,
  type UnlockScreenState,
} from "@/components/keys/unlock-accounts-screen";
import { safeRedirect } from "@/lib/safe-redirect";
import { ledgerErrorMessage } from "@/lib/sync/errors";
import { startWithoutBackup, syncKeyrings } from "@/lib/sync/keys";
import { useKeyStore } from "@/stores/key-store";

export default function UnlockPageClient({ next }: { next: string }) {
  const router = useRouter();
  const keyStatus = useKeyStore((state) => state.status);
  const [state, setState] = useState<UnlockScreenState>({ kind: "choose" });
  const destination = safeRedirect(next);

  useEffect(() => {
    if (keyStatus === "ready") router.replace(destination);
  }, [keyStatus, destination, router]);

  const startWithoutBackupAndContinue = useCallback(async () => {
    setState({ kind: "loading", done: 0, total: 0 });
    try {
      await startWithoutBackup();
      await syncKeyrings();
      router.replace(destination);
    } catch (error) {
      setState({ kind: "error", message: ledgerErrorMessage(error) });
    }
  }, [destination, router]);

  return (
    <UnlockAccountsScreen
      hasPasskeyBackup={false}
      passkeySupported={false}
      hasOtherDevice={false}
      state={state}
      onUsePasskey={() => {}}
      onApproveFromOtherDevice={() => {}}
      onStartWithoutBackup={() => void startWithoutBackupAndContinue()}
      onCancelApproval={() => {}}
    />
  );
}
