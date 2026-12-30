"use client";

import { useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { SecuritySettings } from "@/account/ui/settings/security-settings";
import { useClientOnly } from "@/shared/device/use-client-only";
import { haptics } from "@/shared/device/haptics";
import { supportsPasskeyBackup } from "@/keys/infrastructure/passkey";
import { createPasskeyBackup, removePasskeyBackup } from "@/keys/application/back-up-account";
import { loadAccountSecurity, type AccountSecurity } from "@/keys/application/connected-devices";
import { disconnectDeviceKeepingPixAndRooms } from "@/account/application/disconnect-device";
import { removeLocalAccountKeys } from "@/account/application/sign-in-listener";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { useKeyStore } from "@/keys/application/keys-store";
import { settleAccountKeys } from "@/keys/application/unlock-account";

type Inventory = { key: string; value: AccountSecurity };
type Action = { kind: "add" } | { kind: "remove" | "disconnect"; id: string } | { kind: "removeLocalKeys" };

export function AccountSecuritySection({ user }: { user: { id: string; handle: string } }) {
  const passkeySupported = useClientOnly(supportsPasskeyBackup);
  const generation = useKeyStore((state) =>
    state.status === "ready" && state.account?.userId === user.id ? state.account.generation : null,
  );
  const keysUnknown = useKeyStore((state) => state.status === "unknown");
  const [keysChecked, setKeysChecked] = useState(false);
  const [reads, setReads] = useState(0);
  const [inventory, setInventory] = useState<Inventory | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [action, setAction] = useState<Action | null>(null);
  const [error, setError] = useState<string | null>(null);
  const localKeysRemovalStarted = useRef(false);
  const disconnecting = action?.kind === "disconnect";
  const loadKey = generation === null || disconnecting ? null : `${generation}:${reads}`;

  // Saved data opens the screen before the keys. The section holds its place until that check is over.
  useEffect(() => {
    if (!keysUnknown) return;
    let current = true;
    const finish = () => {
      if (current) setKeysChecked(true);
    };
    settleAccountKeys().then(finish, finish);
    return () => {
      current = false;
    };
  }, [keysUnknown]);

  useEffect(() => {
    if (loadKey === null) return;
    let current = true;
    loadAccountSecurity().then(
      (value) => {
        if (!current) return;
        setInventory({ key: loadKey, value });
        setLoadFailed(false);
      },
      () => {
        if (current) setLoadFailed(true);
      },
    );
    return () => {
      current = false;
    };
  }, [loadKey]);

  const openingKeys = keysUnknown && !keysChecked;
  if (generation === null && !disconnecting && !openingKeys) return null;
  const shown = disconnecting || inventory?.key === loadKey ? inventory?.value : null;

  function run(next: Action, work: () => Promise<string | null>) {
    if (action !== null) return;
    setError(null);
    setAction(next);
    work()
      .catch(requestErrorMessage)
      .then((failure) => {
        setAction((current) => (current === next ? null : current));
        if (failure !== null) {
          haptics.error();
          setError(failure);
        }
        setReads((count) => count + 1);
      });
  }

  function removeLocalKeys(expectedUserId: string) {
    if (action !== null || localKeysRemovalStarted.current) return;
    localKeysRemovalStarted.current = true;
    const next: Action = { kind: "removeLocalKeys" };
    setError(null);
    setAction(next);
    removeLocalAccountKeys(expectedUserId).catch((cause: unknown) => {
      localKeysRemovalStarted.current = false;
      setAction((current) => (current === next ? null : current));
      haptics.error();
      const failure = requestErrorMessage(cause);
      const keys = useKeyStore.getState();
      if (keys.status === "ready" && keys.account?.userId === expectedUserId) {
        setError(failure);
      } else {
        toast.error(failure);
      }
    });
  }

  return (
    <SecuritySettings
      passkeySupported={passkeySupported}
      backups={shown?.backups ?? null}
      devices={shown?.devices ?? null}
      loadFailed={loadFailed}
      onRetryLoad={() => {
        setLoadFailed(false);
        setReads((count) => count + 1);
      }}
      adding={action?.kind === "add"}
      removingBackupId={action?.kind === "remove" ? action.id : null}
      disconnectingDeviceId={action?.kind === "disconnect" ? action.id : null}
      removingLocalKeys={action?.kind === "removeLocalKeys"}
      error={error}
      onDismissError={() => setError(null)}
      onAddPasskey={() =>
        run({ kind: "add" }, async () => {
          const result = await createPasskeyBackup(user);
          return result.kind === "ok" || result.kind === "cancelled" ? null : "Não deu para criar a chave de acesso.";
        })
      }
      onRemoveBackup={(id) =>
        run({ kind: "remove", id }, async () => {
          await removePasskeyBackup(id);
          return null;
        })
      }
      onDisconnectDevice={(id) =>
        run({ kind: "disconnect", id }, async () => {
          await disconnectDeviceKeepingPixAndRooms(id);
          return null;
        })
      }
      onRemoveLocalKeys={() => removeLocalKeys(user.id)}
    />
  );
}
