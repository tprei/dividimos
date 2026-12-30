// Group-invite link transport.
//
// The invite modal advertises an invite link as a QR payload, so the scanners
// must recognize exactly the shapes `invite-link-key.ts` describes (or a path
// that lost its fragment) and nothing else. This module is the single source
// of truth for reading those links, mirroring the origin and shape discipline
// `claim-link.ts` applies to guest credentials.

import { PRODUCTION_CLAIM_ORIGIN } from "./claim-link";
import { INVITE_TOKEN_RE, inviteLinkKeyFromHash, inviteLinkPath } from "./invite-link-key";

export interface JoinQrResult {
  token: string;
  linkKey: string | null;
  url: string;
}

const WHITESPACE_RE = /\s/;

const LOOPBACK_ORIGIN_RE = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\]):\d+$/;

function isAcceptedOrigin(origin: string): boolean {
  if (origin === PRODUCTION_CLAIM_ORIGIN) return true;
  if (process.env.NODE_ENV === "production") return false;
  return LOOPBACK_ORIGIN_RE.test(origin);
}

/**
 * Parse a scanned invite link.
 *
 * Accepts only the production origin (plus loopback outside production) with
 * pathname exactly `/join/<token>`, no query, and either no fragment or a
 * well-formed link key. Relative inputs starting with `/` resolve against the
 * production origin.
 *
 * @returns What the path and the fragment carry, and the local join path, or `null`.
 */
export function parseJoinQrCode(data: string): JoinQrResult | null {
  if (WHITESPACE_RE.test(data)) return null;

  let parsed: URL;
  try {
    parsed = new URL(data, PRODUCTION_CLAIM_ORIGIN);
  } catch {
    return null;
  }

  if (parsed.search !== "") return null;
  if (!isAcceptedOrigin(parsed.origin)) return null;

  const segments = parsed.pathname.split("/");
  if (segments.length !== 3 || segments[1] !== "join") return null;

  const token = segments[2];
  if (!INVITE_TOKEN_RE.test(token)) return null;
  const linkKey = inviteLinkKeyFromHash(token, parsed.hash);
  if (parsed.hash !== "" && linkKey === null) return null;

  return { token, linkKey, url: inviteLinkPath(token, linkKey) };
}
