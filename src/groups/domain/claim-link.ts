// The claim credential never travels in a URL path, query, header, or OAuth
// state — only in the URL fragment, which browsers do not send to the server.
//
// The app makes `/claim#<secret>`. The secret gives both the token the server
// knows the claim by and the key that opens the group keyring
// (`keys/infrastructure/invite-secret.ts`).
//
// Links made before that are `/claim#gst1_<token>~<linkKey>`, with a token and
// a 32-byte key that share nothing. They open until the last of them expires.
//
// This module is the single source of truth for building and parsing those
// URLs.

import { INVITE_LINK_KEY_RE, isInviteSecret } from "@/groups/domain/invite-link-key";

export const PRODUCTION_CLAIM_ORIGIN = "https://www.dividimos.ai";

/**
 * What a claim link carries: the token and the key to the group's sealed keyring, or only the secret both come out
 * of, as `linkKey`. A link this device made keeps the token next to its secret.
 */
export type ClaimCredential = { token: string; linkKey: string | null } | { token: null; linkKey: string };

export type ClaimQrResult = ClaimCredential & { url: string };

/** The token in a link the server made: `gst1_` + 43 base64url chars (48 bytes total). The app's never shows in a link. */
export const CLAIM_TOKEN_RE = /^gst1_[A-Za-z0-9_-]{43}$/;

// ASCII + Unicode whitespace. QR payloads with any whitespace are rejected
// verbatim — never trimmed — so a trailing padding/whitespace attack cannot
// smuggle extra data past the fragment check.
const WHITESPACE_RE = /\s/;

const LOOPBACK_ORIGIN_RE =
  /^http:\/\/(localhost|127\.0\.0\.1|\[::1\]):\d+$/;

export function isAcceptedAppOrigin(origin: string): boolean {
  if (origin === PRODUCTION_CLAIM_ORIGIN) return true;
  if (process.env.NODE_ENV === "production") return false;
  return LOOPBACK_ORIGIN_RE.test(origin);
}

/** The fragment that carries a claim credential, without the leading `#`. */
export function claimFragment({ token, linkKey }: ClaimCredential): string {
  if (token === null) return linkKey;
  if (linkKey === null) return token;
  return isInviteSecret(linkKey) ? linkKey : `${token}~${linkKey}`;
}

/** The credential a claim fragment carries, or null for anything malformed. */
export function parseClaimFragment(fragment: string): ClaimCredential | null {
  if (isInviteSecret(fragment)) return { token: null, linkKey: fragment };
  const parts = fragment.split("~");
  if (parts.length > 2 || !CLAIM_TOKEN_RE.test(parts[0])) return null;
  if (parts.length === 1) return { token: parts[0], linkKey: null };
  return INVITE_LINK_KEY_RE.test(parts[1]) ? { token: parts[0], linkKey: parts[1] } : null;
}

/**
 * Build the canonical claim URL for a guest. In production this is always the
 * public origin; in dev it is the current window origin so a local server is
 * reachable. The credential lives only in the fragment.
 */
export function buildClaimUrl(credential: ClaimCredential): string {
  const origin =
    process.env.NODE_ENV === "production"
      ? PRODUCTION_CLAIM_ORIGIN
      : window.location.origin;
  return `${origin}/claim#${claimFragment(credential)}`;
}

/**
 * Parse a scanned/read claim URL. Accepts only the production origin (plus
 * loopback in non-production) with pathname exactly `/claim`, empty search,
 * and a fragment that is exactly a claim credential. Relative inputs starting
 * with `/` resolve against the production origin. Returns the credential and
 * the local `/claim#<fragment>` path, or `null` for anything else.
 */
export function parseClaimQrCode(data: string): ClaimQrResult | null {
  // Reject before any URL parsing if the raw input carries whitespace.
  if (WHITESPACE_RE.test(data)) return null;

  let parsed: URL;
  try {
    parsed = new URL(data, PRODUCTION_CLAIM_ORIGIN);
  } catch {
    return null;
  }

  if (parsed.pathname !== "/claim") return null;
  if (parsed.search !== "") return null;
  if (!parsed.hash.startsWith("#")) return null;

  const credential = parseClaimFragment(parsed.hash.slice(1));
  if (!credential) return null;
  if (!isAcceptedAppOrigin(parsed.origin)) return null;

  return { ...credential, url: `/claim#${claimFragment(credential)}` };
}
