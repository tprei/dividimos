import { claimFragment, parseClaimFragment, type ClaimCredential } from "./claim-qr";
import { inviteLinkPath } from "./invite-link-key";
import { parseJoinQrCode } from "./join-qr";

const SLOT = "dividimos.link-auth-handoff";
const MAX_AGE_MS = 30 * 60 * 1000;

export type LinkAuthHandoff = { kind: "invite"; token: string; linkKey: string }
  | { kind: "claim"; credential: ClaimCredential };
export type LinkAuthDestination = { kind: "invite"; token: string } | { kind: "claim" };

function parseLink(value: unknown): LinkAuthHandoff | null {
  if (typeof value !== "object" || value === null || !("kind" in value)) return null;
  if (value.kind === "invite" && "token" in value && typeof value.token === "string"
      && "linkKey" in value && typeof value.linkKey === "string") {
    const invite = parseJoinQrCode(inviteLinkPath(value.token, value.linkKey));
    if (invite?.token === value.token && invite.linkKey === value.linkKey) {
      return { kind: "invite", token: value.token, linkKey: value.linkKey };
    }
  }
  if (value.kind === "claim" && "credential" in value) {
    const c = value.credential;
    if (typeof c === "object" && c !== null && "token" in c && typeof c.token === "string"
        && "linkKey" in c && (c.linkKey === null || typeof c.linkKey === "string")) {
      const fragment = claimFragment({ token: c.token, linkKey: c.linkKey });
      const credential = /\s/.test(fragment) ? null : parseClaimFragment(fragment);
      if (credential?.token === c.token && credential.linkKey === c.linkKey) return { kind: "claim", credential };
    }
  }
  return null;
}

export function stageLinkAuthHandoff(input: LinkAuthHandoff): boolean {
  clearLinkAuthHandoff();
  const link = parseLink(input);
  if (link === null) return false;
  try {
    const raw = JSON.stringify({ version: 1, storedAt: Date.now(), link });
    sessionStorage.setItem(SLOT, raw);
    if (sessionStorage.getItem(SLOT) === raw) return true;
  } catch {
    clearLinkAuthHandoff();
    return false;
  }
  clearLinkAuthHandoff();
  return false;
}

export function takeLinkAuthHandoff(input: LinkAuthDestination): LinkAuthHandoff | null {
  try {
    const raw = sessionStorage.getItem(SLOT);
    sessionStorage.removeItem(SLOT);
    if (raw === null) return null;
    const record: unknown = JSON.parse(raw);
    if (typeof record !== "object" || record === null || !("version" in record) || record.version !== 1
        || !("storedAt" in record) || typeof record.storedAt !== "number" || !("link" in record)) return null;
    const elapsed = Date.now() - record.storedAt;
    if (!(elapsed >= 0 && elapsed <= MAX_AGE_MS)) return null;
    const link = parseLink(record.link);
    if (link?.kind !== input.kind) return null;
    return link.kind === "claim" || (input.kind === "invite" && link.token === input.token) ? link : null;
  } catch {
    return null;
  }
}

export function clearLinkAuthHandoff(): void {
  try {
    sessionStorage.removeItem(SLOT);
    sessionStorage.removeItem("dividimos.claim.handoff");
    for (let index = Math.min(sessionStorage.length, 1024) - 1; index >= 0; index -= 1) {
      const key = sessionStorage.key(index);
      if (key?.startsWith("dividimos.join-link-key.")) sessionStorage.removeItem(key);
    }
  } catch {
    return;
  }
}
