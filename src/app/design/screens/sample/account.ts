import { grantAiConsent } from "@/expenses/infrastructure/ai-consent";
import { useKeyStore } from "@/keys/application/keys-store";
import { marina } from "./people";
import { minutesAgo, timeDaysAgo } from "./time";

const placeholderKey = await crypto.subtle.importKey("raw", new Uint8Array(32), "AES-GCM", false, ["encrypt"]);

export function unlockSampleAccount(): void {
  useKeyStore.setState({
    account: {
      userId: marina.id,
      generation: 1,
      identityPublicRaw: new Uint8Array(65),
      encryptionPublicRaw: new Uint8Array(65),
      signingKey: placeholderKey,
      decryptionKey: placeholderKey,
      selfDataKey: placeholderKey,
      vendorDataKey: placeholderKey,
      receiptDigestKey: new Uint8Array(32),
    },
  });
}

export function allowSampleAi(): void {
  grantAiConsent(marina.id, new Date(timeDaysAgo(20, 10)));
}

function device(id: string, label: string, lastSeenAt: string, current: boolean) {
  return { id, label, createdAt: timeDaysAgo(60, 12), lastSeenAt, revokedAt: null, current };
}

const thisDevice = device("device-phone", "Chrome no Android", minutesAgo(1), true);

export const protectedAccount = {
  list_account_key_backups: [
    {
      id: "7d1f3c9a-4b2e-4f6a-9c1d-2a8b5e0f3d47",
      generation: 1,
      credentialIdDigest: `\\x${"00".repeat(32)}`,
      sealedBundle: "\\x00",
      createdAt: timeDaysAgo(45, 19),
    },
  ],
  list_my_devices: [thisDevice, device("device-laptop", "Firefox no Linux", timeDaysAgo(2, 21), false)],
};

export const newAccount = {
  list_account_key_backups: [],
  list_my_devices: [thisDevice],
};
