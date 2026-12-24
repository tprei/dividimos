import { onAuthGenerationChange } from "@/shared/backend/session";
import type { DirectoryKeyRow } from "@/keys/infrastructure/key-directory-wire";
import { useKeyStore } from "@/keys/application/keys-store";

export type KeyringFlight = { auth: number; queued: boolean; run: Promise<void> };

export const keySession = {
  // Current epoch per group as of the last loadGroupKeys run; the source of
  // truth for currentEpochKey and the pending group-key release between syncs.
  currentEpochs: new Map<string, number>(),
  // A group this device created after a sync's read started is missing from
  // that read; the stamp keeps the sync from forgetting it.
  keyringClock: 0,
  localEpochStamps: new Map<string, number>(),
  // A rejected key remains on disk but cannot be used again in this auth generation.
  // previewKey comes from the same verified bytes, so a push preview never re-reads the keystore.
  epochKeyCache: new Map<string, { generation: number; key: CryptoKey | null; previewKey: CryptoKey | null }>(),
  // The directory hides people who share no group with the caller, so the
  // active key a handle lookup returned is the only way to wrap for a new
  // contact. Kept per auth generation; the server stays the source of the key.
  contactKeys: new Map<string, { auth: number; row: DirectoryKeyRow }>(),
  // The shell, the auth listener and a key-dependent write can all ask for the
  // account at once; sharing one run per (auth generation, user) keeps a first
  // device from registering two generations.
  ensuring: new Map<string, Promise<void>>(),
  rotations: new Map<string, Promise<boolean>>(),
  publishedReshareClock: 0,
  releasesInFlight: new Map<string, symbol>(),
  settledReleases: new Set<string>(),
  keyringFlight: null as KeyringFlight | null,
  // account_keys.read allows 120 reads per user in a fixed 60 s window, so
  // after one refusal no directory read can pass before this time.
  directoryPausedUntil: 0,
};

onAuthGenerationChange(() => {
  keySession.currentEpochs.clear();
  keySession.localEpochStamps.clear();
  keySession.keyringClock = 0;
  keySession.publishedReshareClock = 0;
  keySession.releasesInFlight.clear();
  keySession.settledReleases.clear();
  keySession.epochKeyCache.clear();
  keySession.contactKeys.clear();
  keySession.ensuring.clear();
  keySession.rotations.clear();
  keySession.keyringFlight = null;
  keySession.directoryPausedUntil = 0;
  useKeyStore.getState().setGroupEpochs({});
});
