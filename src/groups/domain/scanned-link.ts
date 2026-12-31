// What a scanner does with a group-invite link.
//
// `parseGroupInviteQrCode` in `invite-link.ts` is the single source of truth
// for reading those links. This module adds the local join path of the link it
// read.

import { type GroupInviteQrResult, parseGroupInviteQrCode } from "./invite-link";
import { inviteLinkPath } from "./invite-link-key";

export interface JoinQrResult extends GroupInviteQrResult {
  url: string;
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
  const invite = parseGroupInviteQrCode(data);
  return invite && { ...invite, url: inviteLinkPath(invite.token, invite.linkKey) };
}
