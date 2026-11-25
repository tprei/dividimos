// An invite link into a keyringed group carries its link key in the URL
// fragment (`/join/<token>#<linkKey>`), so the key never reaches the server.
// The key is 32 random bytes, base64url without padding.

export const INVITE_LINK_KEY_RE = /^[A-Za-z0-9_-]{43}$/;

const STORAGE_PREFIX = "dividimos.join-link-key.";

/** The link key a `#<key>` fragment carries, or null for an empty or malformed one. */
export function inviteLinkKeyFromHash(hash: string): string | null {
  const key = hash.startsWith("#") ? hash.slice(1) : hash;
  return INVITE_LINK_KEY_RE.test(key) ? key : null;
}

export function inviteLinkPath(token: string, linkKey: string | null): string {
  return linkKey === null ? `/join/${token}` : `/join/${token}#${linkKey}`;
}

/**
 * Signing in leaves the page and the fragment with it. The key waits in this
 * tab's session storage, never in a query string the auth redirect would send
 * to a server.
 */
export function rememberInviteLinkKey(token: string, linkKey: string): void {
  try {
    window.sessionStorage.setItem(`${STORAGE_PREFIX}${token}`, linkKey);
  } catch {
    // Without session storage the joiner falls back to a member releasing the group.
  }
}

export function rememberedInviteLinkKey(token: string): string | null {
  try {
    return inviteLinkKeyFromHash(window.sessionStorage.getItem(`${STORAGE_PREFIX}${token}`) ?? "");
  } catch {
    return null;
  }
}

export function forgetInviteLinkKey(token: string): void {
  try {
    window.sessionStorage.removeItem(`${STORAGE_PREFIX}${token}`);
  } catch {
    // Nothing was stored.
  }
}
