import { Capacitor } from "@capacitor/core";
import { beforeEach, expect, it, vi } from "vitest";
import { utf8 } from "@/shared/kernel/bytes";
import { passkeyPrfSalt } from "./labels";
import { createBackupPasskey, readBackupPasskey, supportsPasskeyBackup } from "./passkey";

vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: vi.fn() } }));

class FakeCredential {
  readonly id = "credential";
  readonly type = "public-key";
  constructor(
    readonly rawId: ArrayBuffer,
    private readonly prf: AuthenticationExtensionsPRFOutputs,
  ) {}
  getClientExtensionResults(): AuthenticationExtensionsClientOutputs {
    return { prf: this.prf };
  }
}

const create = vi.fn<(options: CredentialCreationOptions) => Promise<Credential | null>>();
const get = vi.fn<(options: CredentialRequestOptions) => Promise<Credential | null>>();
const RAW_ID = new Uint8Array(16).fill(7);
const OUTPUT = new Uint8Array(32).fill(9);
const USER = { id: "11111111-1111-4111-8111-111111111111", handle: "ana" };
const withPrf = (prf: AuthenticationExtensionsPRFOutputs, rawId: Uint8Array = RAW_ID) =>
  new FakeCredential(rawId.slice().buffer, prf);

function userHandle(creation: CredentialCreationOptions | undefined): Uint8Array {
  const id = creation?.publicKey?.user.id;
  if (id instanceof ArrayBuffer) return new Uint8Array(id);
  if (ArrayBuffer.isView(id)) return new Uint8Array(id.buffer, id.byteOffset, id.byteLength);
  return new Uint8Array();
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(Capacitor.isNativePlatform).mockReturnValue(false);
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("location", { hostname: "dividimos.app" });
  vi.stubGlobal("PublicKeyCredential", FakeCredential);
  vi.stubGlobal("navigator", { credentials: { create, get } });
});

it("creates a discoverable, verified credential on this origin and keeps its 32-byte PRF output", async () => {
  create.mockResolvedValue(withPrf({ enabled: true, results: { first: OUTPUT.slice().buffer } }));
  await expect(createBackupPasskey(USER)).resolves.toStrictEqual({ kind: "ok", credentialId: RAW_ID, output: OUTPUT });
  const publicKey = create.mock.calls[0]?.[0].publicKey;
  expect(publicKey).toMatchObject({
    rp: { id: "dividimos.app", name: "Dividimos" },
    user: { name: "@ana", displayName: "@ana" },
    pubKeyCredParams: [
      { type: "public-key", alg: -7 },
      { type: "public-key", alg: -257 },
    ],
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
  });
  const handle = userHandle(create.mock.calls[0]?.[0]);
  expect(handle).toHaveLength(32);
  expect(handle).not.toEqual(utf8(USER.id));
  expect(publicKey?.extensions?.prf?.eval?.first).toStrictEqual((await passkeyPrfSalt()).buffer);
  expect(get).not.toHaveBeenCalled();
});

it("registers a second backup on the same login under a fresh user handle without excluding credentials", async () => {
  const otherId = new Uint8Array(16).fill(8);
  create
    .mockResolvedValueOnce(withPrf({ enabled: true, results: { first: OUTPUT.slice().buffer } }))
    .mockResolvedValueOnce(withPrf({ enabled: true, results: { first: OUTPUT.slice().buffer } }, otherId));
  await expect(createBackupPasskey(USER)).resolves.toStrictEqual({ kind: "ok", credentialId: RAW_ID, output: OUTPUT });
  await expect(createBackupPasskey(USER)).resolves.toStrictEqual({ kind: "ok", credentialId: otherId, output: OUTPUT });
  expect(create).toHaveBeenCalledTimes(2);
  const handles = create.mock.calls.map(([creation]) => userHandle(creation));
  for (const handle of handles) {
    expect(handle).toHaveLength(32);
    expect(handle).not.toEqual(utf8(USER.id));
  }
  expect(handles[0]).not.toEqual(handles[1]);
  for (const [creation] of create.mock.calls) {
    expect(creation.publicKey?.rp).toStrictEqual({ id: "dividimos.app", name: "Dividimos" });
    expect(creation.publicKey?.excludeCredentials).toBeUndefined();
  }
});

it("asks the new credential once more when creation enables PRF without an output", async () => {
  create.mockResolvedValue(withPrf({ enabled: true }));
  get.mockResolvedValue(withPrf({ results: { first: OUTPUT.slice().buffer } }));
  await expect(createBackupPasskey(USER)).resolves.toStrictEqual({ kind: "ok", credentialId: RAW_ID, output: OUTPUT });
  expect(get).toHaveBeenCalledOnce();
  expect(get.mock.calls[0]?.[0].publicKey?.allowCredentials).toStrictEqual([
    { type: "public-key", id: RAW_ID.slice().buffer },
  ]);
});

it("reports no PRF when neither creation nor the follow-up assertion yields 32 bytes", async () => {
  create.mockResolvedValueOnce(withPrf({ enabled: false }));
  await expect(createBackupPasskey(USER)).resolves.toEqual({ kind: "no_prf" });
  expect(get).not.toHaveBeenCalled();
  create.mockResolvedValueOnce(withPrf({ enabled: true }));
  get.mockResolvedValueOnce(withPrf({ results: { first: new Uint8Array(16).buffer } }));
  await expect(createBackupPasskey(USER)).resolves.toEqual({ kind: "no_prf" });
});

it("reads a discoverable credential, treats a dismissed prompt as cancelled and surfaces other failures", async () => {
  get.mockResolvedValueOnce(withPrf({ results: { first: OUTPUT.slice().buffer } }));
  await expect(readBackupPasskey()).resolves.toStrictEqual({ kind: "ok", credentialId: RAW_ID, output: OUTPUT });
  expect(get.mock.calls[0]?.[0].publicKey).toMatchObject({
    rpId: "dividimos.app",
    allowCredentials: undefined,
    userVerification: "required",
  });
  get.mockRejectedValueOnce(new DOMException("dismissed", "NotAllowedError"));
  await expect(readBackupPasskey()).resolves.toEqual({ kind: "cancelled" });
  get.mockRejectedValueOnce(new DOMException("blocked", "SecurityError"));
  await expect(readBackupPasskey()).rejects.toMatchObject({ name: "SecurityError" });
});

it("never prompts in the native apps or outside a secure context", async () => {
  vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
  expect(supportsPasskeyBackup()).toBe(false);
  await expect(createBackupPasskey(USER)).resolves.toEqual({ kind: "no_prf" });
  await expect(readBackupPasskey()).resolves.toEqual({ kind: "no_prf" });
  vi.mocked(Capacitor.isNativePlatform).mockReturnValue(false);
  vi.stubGlobal("isSecureContext", false);
  expect(supportsPasskeyBackup()).toBe(false);
  expect(create).not.toHaveBeenCalled();
  expect(get).not.toHaveBeenCalled();
});
