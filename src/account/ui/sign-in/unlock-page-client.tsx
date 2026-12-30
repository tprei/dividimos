"use client";

import { Capacitor } from "@capacitor/core";
import { UnlockAccountsScreen, type UnlockScreenState } from "@/keys/ui/unlock/unlock-accounts-screen";
import { UnsupportedDeviceScreen } from "@/keys/ui/unlock/unsupported-device-screen";
import { useClientOnly } from "@/shared/device/use-client-only";
import { supportsPasskeyBackup } from "@/keys/infrastructure/passkey";
import { useKeyStore } from "@/keys/application/keys-store";
import { LOADING } from "@/account/ui/sign-in/unlock-flow";
import { useUnlockFlow } from "@/account/ui/sign-in/use-unlock-flow";

const UNLOCKING = { ...LOADING, unlocking: true } satisfies UnlockScreenState;

export function UnlockPageClient({ userId, next }: { userId: string; next: string }) {
  const status = useKeyStore((state) => state.status);
  const supportFailures = useKeyStore((state) => state.supportFailures);
  const passkeySupported = useClientOnly(supportsPasskeyBackup);
  const { state, hasOtherDevice, hasPasskeyBackup, actions } = useUnlockFlow({ userId, next });

  if (status === "unsupported") {
    const platform = Capacitor.getPlatform();
    return (
      <UnsupportedDeviceScreen
        platform={platform === "ios" || platform === "android" ? platform : "web"}
        failures={supportFailures}
        retrying={state === LOADING}
        onRetry={() => actions.current?.retry()}
      />
    );
  }
  return (
    <UnlockAccountsScreen
      hasPasskeyBackup={hasPasskeyBackup}
      passkeySupported={passkeySupported}
      hasOtherDevice={hasOtherDevice}
      state={status === "unlocking" ? UNLOCKING : state}
      onUsePasskey={() => actions.current?.passkey()}
      onApproveFromOtherDevice={() => actions.current?.start()}
      onStartWithoutBackup={() =>
        state.kind === "error" && state.retry ? actions.current?.retry() : actions.current?.friends()
      }
      onCancelApproval={() => actions.current?.cancel()}
    />
  );
}
