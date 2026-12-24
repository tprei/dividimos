import "fake-indexeddb/auto";
import { vi } from "vitest";
import type * as SupportModule from "@/keys/infrastructure/browser-support";
import { accountBundleBytes } from "@/keys/infrastructure/labels";
import { loadAccount, saveAccountBundle, wipeKeystore } from "@/keys/infrastructure/key-storage";
import { rpc, rpcVoid } from "@/shared/backend/rpc";
import { advanceAuthGeneration } from "@/shared/backend/session";
import { RequestError } from "@/shared/kernel/request-error";
import { useKeyStore } from "@/keys/application/keys-store";
import { makeKeys, ME, OTHER, VENDOR_SEED, type Generated } from "./keys-test-fixtures";

const authState = vi.hoisted((): {
  generation: number;
  sessionUserId: string | null;
  listeners: Set<(generation: number) => void>;
} => ({ generation: 0, sessionUserId: null, listeners: new Set() }));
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
vi.mock("@/shared/backend/session", () => ({
  getAuthGeneration: () => authState.generation,
  onAuthGenerationChange: (listener: (generation: number) => void) => {
    authState.listeners.add(listener);
    return () => authState.listeners.delete(listener);
  },
  advanceAuthGeneration: () => {
    authState.generation += 1;
    for (const listener of authState.listeners) listener(authState.generation);
    return authState.generation;
  },
}));

vi.mock("@/keys/infrastructure/browser-support", async (importOriginal) => {
  const actual = await importOriginal<typeof SupportModule>();
  return { ...actual, detectE2eeSupport: vi.fn(actual.detectE2eeSupport) };
});

type DecodeFn = (raw: unknown) => { ok: true; value: unknown } | { ok: false; issue: unknown };

const EMPTY_GROUP_STATE = { currentEpoch: 1, rotationRequiredAt: null, members: [], pending: [], myWraps: [], epochs: [] };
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

async function useLocalAccount(): Promise<Generated> {
  const keys = await makeKeys();
  await saveAccountBundle({
    userId: ME,
    generation: 1,
    bundle: accountBundleBytes(ME, 1, keys.identity.privatePkcs8, keys.encryption.privatePkcs8, VENDOR_SEED),
  });
  useKeyStore.getState().setAccount((await loadAccount(ME))!);
  return keys;
}

async function resetKeysTest(): Promise<void> {
  vi.clearAllMocks();
  advanceAuthGeneration();
  authState.sessionUserId = ME;
  useKeyStore.getState().reset();
  await Promise.all([wipeKeystore(ME), wipeKeystore(OTHER)]);
}

export { authState, type DecodeFn, EMPTY_GROUP_STATE, respondWith, resetKeysTest, useLocalAccount };
