import { fromBase64Url, toBase64Url, utf8 } from "@/shared/kernel/bytes";
import { hkdfSha256, randomBytes } from "./hash";
import { GUEST_LINK_KEY_INFO, GUEST_LINK_TOKEN_INFO, INVITE_LINK_KEY_INFO, INVITE_LINK_TOKEN_INFO } from "./labels";

const SECRET_BYTES = 16;
// 40 characters. The server's own tokens have 32 or, in the first links, 36, so it can tell the app's from those.
const INVITE_TOKEN_BYTES = 30;
const GUEST_TOKEN_BYTES = 32;
const KEY_BYTES = 32;

/** The token the server knows a link by, and the key that opens what the link seals. */
export type LinkCredentials = { token: string; key: Uint8Array };

/** A short link's secret, the 22 characters after its `#`. */
export function newInviteSecret(): string {
  return toBase64Url(randomBytes(SECRET_BYTES));
}

function derive(secret: string, info: string, length: number): Promise<Uint8Array> {
  return hkdfSha256({ ikm: fromBase64Url(secret), salt: new Uint8Array(0), info: utf8(info), length });
}

/**
 * What a group's short link is made of. The token and the key both come out of the secret and neither gives the
 * other away, so the server keeps the token and still cannot open what the link seals.
 */
export async function credentialsFromInviteSecret(secret: string): Promise<LinkCredentials> {
  const [token, key] = await Promise.all([
    derive(secret, INVITE_LINK_TOKEN_INFO, INVITE_TOKEN_BYTES),
    derive(secret, INVITE_LINK_KEY_INFO, KEY_BYTES),
  ]);
  return { token: toBase64Url(token), key };
}

/** The same for a guest's short link. The server's own claim tokens start with `gst1_`, the app's with `gst2_`. */
export async function credentialsFromGuestSecret(secret: string): Promise<LinkCredentials> {
  const [token, key] = await Promise.all([
    derive(secret, GUEST_LINK_TOKEN_INFO, GUEST_TOKEN_BYTES),
    derive(secret, GUEST_LINK_KEY_INFO, KEY_BYTES),
  ]);
  return { token: `gst2_${toBase64Url(token)}`, key };
}
