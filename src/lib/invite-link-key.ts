// An invite link into a keyringed group carries its link key in the URL
// fragment (`/join/<token>#<linkKey>`), so the key never reaches the server.
// The key is 32 random bytes, base64url without padding.

export const INVITE_LINK_KEY_RE = /^[A-Za-z0-9_-]{43}$/;

/** The link key a `#<key>` fragment carries, or null for an empty or malformed one. */
export function inviteLinkKeyFromHash(hash: string): string | null {
  const key = hash.startsWith("#") ? hash.slice(1) : hash;
  return INVITE_LINK_KEY_RE.test(key) ? key : null;
}

export function inviteLinkPath(token: string, linkKey: string | null): string {
  return linkKey === null ? `/join/${token}` : `/join/${token}#${linkKey}`;
}
