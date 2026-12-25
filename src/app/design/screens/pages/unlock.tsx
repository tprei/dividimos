import { UnlockPageClient } from "@/account/ui/sign-in/unlock-page-client";
import { useKeyStore, type KeyState } from "@/keys/application/keys-store";
import { answerKeyChecks } from "../sample/keys";
import { marina } from "../sample/people";
import { timeDaysAgo } from "../sample/time";
import type { RenderedScreen, Screens } from "../screen";

function unlockScreen(
  keys: Partial<KeyState>,
  answers?: Record<string, unknown>,
): RenderedScreen {
  return {
    path: "/auth/unlock",
    shell: "none",
    answers,
    prepare: () => {
      useKeyStore.setState(keys);
      answerKeyChecks(Promise.resolve());
    },
    render: () => <UnlockPageClient userId={marina.id} next="/app" />,
  };
}

const otherPhone = {
  id: "device-phone",
  label: "iPhone de Marina",
  createdAt: timeDaysAgo(40, 9),
  lastSeenAt: timeDaysAgo(1, 21),
  revokedAt: null,
  current: false,
};

const passkeyBackup = {
  id: "2f6b1c9e-8a4d-4f0b-b7c3-5d9e1a2f4c60",
  generation: 1,
  credentialIdDigest: `\\x${"ab".repeat(32)}`,
  sealedBundle: "\\xab",
  createdAt: timeDaysAgo(40, 9),
};

export const screens: Screens = {
  filled: unlockScreen(
    { status: "needs_unlock" },
    { list_my_devices: [otherPhone], list_account_key_backups: [passkeyBackup] },
  ),
  empty: unlockScreen({ status: "needs_unlock" }, { list_my_devices: [], list_account_key_backups: [] }),
  loading: unlockScreen({ status: "unknown" }),
};
