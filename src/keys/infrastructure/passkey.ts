import { Capacitor } from "@capacitor/core";
import { asBufferSource } from "@/shared/kernel/bytes";
import { randomBytes } from "./hash";
import { passkeyPrfSalt } from "./labels";

export type PasskeyPrfResult =
  { kind: "ok"; credentialId: Uint8Array; output: Uint8Array } | { kind: "no_prf" | "cancelled" | "not_found" };

const PRF_OUTPUT_BYTES = 32;
const CHALLENGE_BYTES = 32;
const USER_HANDLE_BYTES = 32;
const COSE_ES256 = -7;
const COSE_RS256 = -257;

export function supportsPasskeyBackup(): boolean {
  return (
    !Capacitor.isNativePlatform() &&
    globalThis.isSecureContext === true &&
    typeof globalThis.PublicKeyCredential === "function" &&
    typeof navigator.credentials?.create === "function" &&
    typeof navigator.credentials.get === "function"
  );
}

function prfOutput(prf: AuthenticationExtensionsPRFOutputs | undefined): Uint8Array | null {
  const first = prf?.results?.first;
  if (first === undefined) return null;
  const bytes = ArrayBuffer.isView(first)
    ? new Uint8Array(first.buffer, first.byteOffset, first.byteLength)
    : new Uint8Array(first);
  return bytes.length === PRF_OUTPUT_BYTES ? bytes.slice() : null;
}

async function ceremony(request: () => Promise<Credential | null>): Promise<PublicKeyCredential | null> {
  try {
    const credential = await request();
    return credential instanceof PublicKeyCredential ? credential : null;
  } catch (error) {
    if (error instanceof DOMException && error.name === "NotAllowedError") return null;
    throw error;
  }
}

async function assertWithPrf(
  salt: Uint8Array,
  allowCredentials?: PublicKeyCredentialDescriptor[],
): Promise<PasskeyPrfResult> {
  const credential = await ceremony(() =>
    navigator.credentials.get({
      publicKey: {
        challenge: asBufferSource(randomBytes(CHALLENGE_BYTES)),
        rpId: location.hostname,
        allowCredentials,
        userVerification: "required",
        extensions: { prf: { eval: { first: asBufferSource(salt) } } },
      },
    }),
  );
  if (!credential) return { kind: "cancelled" };
  const output = prfOutput(credential.getClientExtensionResults().prf);
  return output ? { kind: "ok", credentialId: new Uint8Array(credential.rawId), output } : { kind: "no_prf" };
}

export async function createBackupPasskey(user: { handle: string }): Promise<PasskeyPrfResult> {
  if (!supportsPasskeyBackup()) return { kind: "no_prf" };
  const salt = await passkeyPrfSalt();
  const credential = await ceremony(() =>
    navigator.credentials.create({
      publicKey: {
        rp: { id: location.hostname, name: "Dividimos" },
        user: {
          id: asBufferSource(randomBytes(USER_HANDLE_BYTES)),
          name: `@${user.handle}`,
          displayName: `@${user.handle}`,
        },
        challenge: asBufferSource(randomBytes(CHALLENGE_BYTES)),
        pubKeyCredParams: [
          { type: "public-key", alg: COSE_ES256 },
          { type: "public-key", alg: COSE_RS256 },
        ],
        authenticatorSelection: { residentKey: "required", requireResidentKey: true, userVerification: "required" },
        extensions: { prf: { eval: { first: asBufferSource(salt) } } },
      },
    }),
  );
  if (!credential) return { kind: "cancelled" };
  const prf = credential.getClientExtensionResults().prf;
  const credentialId = new Uint8Array(credential.rawId);
  const output = prfOutput(prf);
  if (output) return { kind: "ok", credentialId, output };
  if (prf?.enabled !== true) return { kind: "no_prf" };
  return assertWithPrf(salt, [{ type: "public-key", id: asBufferSource(credentialId) }]);
}

export async function readBackupPasskey(): Promise<PasskeyPrfResult> {
  if (!supportsPasskeyBackup()) return { kind: "no_prf" };
  return assertWithPrf(await passkeyPrfSalt());
}
