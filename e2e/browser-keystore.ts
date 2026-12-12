import { fromBase64Url } from "@/lib/e2ee/bytes";
import { saveAccountBundle } from "@/lib/e2ee/keystore";

/** Saves a seeded account's key bundle into this origin's keystore, as the device that registered it. */
export function seedAccount(userId: string, generation: number, bundle: string): Promise<void> {
  return saveAccountBundle({ userId, generation, bundle: fromBase64Url(bundle) });
}
