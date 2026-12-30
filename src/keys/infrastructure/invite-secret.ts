import { fromBase64Url, toBase64Url, utf8 } from "@/shared/kernel/bytes";
import { hkdfSha256, randomBytes } from "./hash";
import { INVITE_LINK_KEY_INFO, INVITE_LINK_TOKEN_INFO } from "./labels";

const SECRET_BYTES = 16;
// 40 characters. The server's own tokens have 32 or, in the first links, 36, so it can tell the app's from those.
const TOKEN_BYTES = 30;
const KEY_BYTES = 32;

/** A short invite link's secret, the 22 characters after its `#`. */
export function newInviteSecret(): string {
  return toBase64Url(randomBytes(SECRET_BYTES));
}

/**
 * The token the server knows a short link by, and the key that opens the group. Both come out of the secret and
 * neither gives the other away, so the server keeps the token and still cannot open what the link seals.
 */
export async function credentialsFromInviteSecret(secret: string): Promise<{ token: string; key: Uint8Array }> {
  const ikm = fromBase64Url(secret);
  const derive = (info: string, length: number) => hkdfSha256({ ikm, salt: new Uint8Array(0), info: utf8(info), length });
  const [token, key] = await Promise.all([
    derive(INVITE_LINK_TOKEN_INFO, TOKEN_BYTES),
    derive(INVITE_LINK_KEY_INFO, KEY_BYTES),
  ]);
  return { token: toBase64Url(token), key };
}
