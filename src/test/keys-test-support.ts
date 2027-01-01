import "fake-indexeddb/auto";
import { vi } from "vitest";
import type * as SupportModule from "@/keys/infrastructure/browser-support";
import { accountBundleBytes } from "@/keys/infrastructure/labels";
import { loadAccount, saveAccountBundle } from "@/keys/infrastructure/key-storage";
import { wipeKeystore } from "@/keys/infrastructure/key-database";
import { rpc, rpcVoid } from "@/shared/backend/rpc";
import { RequestError } from "@/shared/kernel/request-error";
import { useKeyStore } from "@/keys/application/keys-store";
import { makeKeys, ME, OTHER, VENDOR_SEED, type Generated } from "./keys-test-fixtures";
import { startNewSession } from "@/shared/backend/session";

const authState = vi.hoisted((): { sessionUserId: string | null } => ({ sessionUserId: null }));
vi.mock("@/shared/backend/rpc", () => ({
  rpc: vi.fn(),
  rpcVoid: vi.fn(),
  getSupabase: () => ({
    auth: {
      getSession: async () => ({
        data: { session: authState.sessionUserId === null ? null : { user: { id: authState.sessionUserId } } },
      }),
    },
  }),
}));

vi.mock("@/keys/infrastructure/browser-support", async (importOriginal) => {
  const actual = await importOriginal<typeof SupportModule>();
  return { ...actual, detectE2eeSupport: vi.fn(actual.detectE2eeSupport) };
});

type DecodeFn = (raw: unknown) => { ok: true; value: unknown } | { ok: false; issue: unknown };

const EMPTY_GROUP_STATE = {
  currentEpoch: 1,
  rotationRequiredAt: null,
  members: [],
  pending: [],
  myWraps: [],
  epochs: [],
};
const NO_GROUP_STATE: Record<string, () => unknown> = {
  get_group_keyring_state: () => EMPTY_GROUP_STATE,
};

function respondWith(handlers: Record<string, () => unknown>): void {
  vi.mocked(rpc).mockImplementation(async (name: string, _args: unknown, decode: DecodeFn) => {
    const handler = handlers[name] ?? NO_GROUP_STATE[name];
    if (!handler) throw new RequestError("unknown", { message: `unexpected rpc: ${String(name)}` });
    const decoded = decode(await handler());
    if (!decoded.ok) throw new RequestError("invalid_wire");
    return decoded.value;
  });
  vi.mocked(rpcVoid).mockResolvedValue(undefined);
}

async function saveKeys(keys: Generated, generation: number): Promise<void> {
  await saveAccountBundle({
    userId: ME,
    generation,
    bundle: accountBundleBytes(ME, generation, keys.identity.privatePkcs8, keys.encryption.privatePkcs8, VENDOR_SEED),
  });
}

async function useLocalAccount(): Promise<Generated> {
  const keys = await makeKeys();
  await saveKeys(keys, 1);
  useKeyStore.getState().setAccount((await loadAccount(ME))!);
  return keys;
}

async function resetKeysTest(): Promise<void> {
  vi.clearAllMocks();
  startNewSession();
  authState.sessionUserId = ME;
  useKeyStore.getState().reset();
  await Promise.all([wipeKeystore(ME), wipeKeystore(OTHER)]);
}

export { authState, type DecodeFn, EMPTY_GROUP_STATE, respondWith, resetKeysTest, saveKeys, useLocalAccount };
