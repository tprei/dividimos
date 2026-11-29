"use client";

import { useEffect, useState } from "react";
import { SecuritySettings } from "@/components/settings/security-settings";
import { useClientOnly } from "@/hooks/use-client-only";
import { haptics } from "@/hooks/use-haptics";
import { supportsPasskeyBackup } from "@/lib/e2ee/passkey-prf";
import { createPasskeyBackup, removePasskeyBackup } from "@/lib/sync/account-backups";
import { disconnectDevice, loadAccountSecurity, type AccountSecurity } from "@/lib/sync/account-devices";
import { ledgerErrorMessage } from "@/lib/sync/errors";
import { useKeyStore } from "@/stores/key-store";

type Inventory = { key: string; value: AccountSecurity };
type Action = { kind: "add" } | { kind: "remove" | "disconnect"; id: string };

export function AccountSecuritySection({ user }: { user: { id: string; handle: string } }) {
  const passkeySupported = useClientOnly(supportsPasskeyBackup);
  const generation = useKeyStore((state) =>
    state.status === "ready" && state.account?.userId === user.id ? state.account.generation : null);
  const [reads, setReads] = useState(0);
  const [inventory, setInventory] = useState<Inventory | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [action, setAction] = useState<Action | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loadKey = generation === null ? null : `${generation}:${reads}`;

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

  if (generation === null) return null;
  const shown = inventory?.key === loadKey ? inventory.value : null;

  function run(next: Action, work: () => Promise<string | null>) {
    if (action !== null) return;
    setError(null);
    setAction(next);
    work().catch(ledgerErrorMessage).then((failure) => {
      setAction((current) => (current === next ? null : current));
      if (failure !== null) {
        haptics.error();
        setError(failure);
      }
      setReads((count) => count + 1);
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
      error={error}
      onDismissError={() => setError(null)}
      onAddPasskey={() => run({ kind: "add" }, async () => {
        const result = await createPasskeyBackup(user);
        return result.kind === "ok" || result.kind === "cancelled" ? null : "Não deu para criar a chave de acesso.";
      })}
      onRemoveBackup={(id) => run({ kind: "remove", id }, async () => {
        await removePasskeyBackup(id);
        return null;
      })}
      onDisconnectDevice={(id) => run({ kind: "disconnect", id }, async () => {
        await disconnectDevice(id);
        return null;
      })}
    />
  );
}
