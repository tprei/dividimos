// What an invite link carries after the `#` never reaches the server.
//
// The app makes `/join/<code>#<secret>`. The secret gives both the token the
// server knows the link by and the key that opens the group
// (`keys/infrastructure/invite-secret.ts`). The code is the first eight
// characters of that token: the server finds the invite with it and draws the
// page, but only the whole token lets anyone in.
//
// Links made before that are `/join/<token>#<linkKey>`, with a token and a
// 32-byte key that share nothing. They open until the last of them expires.
//
// In both, `linkKey` names what comes after the `#`.

export const INVITE_LINK_KEY_RE = /^[A-Za-z0-9_-]{43}$/;

/** 16 bytes, base64url without padding: the last character only has two bits to hold. */
const INVITE_SECRET_RE = /^[A-Za-z0-9_-]{21}[AQgw]$/;

const INVITE_CODE_LENGTH = 8;

/** What the path of an invite link may carry: a short link's code, or a whole 24-byte token the server made. */
export const INVITE_TOKEN_RE = /^(?:[A-Za-z0-9_-]{8}|[A-Za-z0-9_-]{32})$/;

export function isInviteSecret(linkKey: string): boolean {
  return INVITE_SECRET_RE.test(linkKey);
}

export function inviteCode(token: string): string {
  return token.slice(0, INVITE_CODE_LENGTH);
}

/** The key a link's `#<key>` fragment carries, or null for one that is empty, malformed or not made for its path. */
export function inviteLinkKeyFromHash(token: string, hash: string): string | null {
  const key = hash.startsWith("#") ? hash.slice(1) : hash;
  const matches = token.length === INVITE_CODE_LENGTH ? isInviteSecret(key) : INVITE_LINK_KEY_RE.test(key);
  return matches ? key : null;
}

/** The link's path, from its whole token or from the code already in one. */
export function inviteLinkPath(token: string, linkKey: string | null): string {
  if (linkKey === null) return `/join/${token}`;
  return `/join/${isInviteSecret(linkKey) ? inviteCode(token) : token}#${linkKey}`;
}
