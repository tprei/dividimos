import { z } from "zod/mini";
import { JsNumber } from "@/lib/storage-wire";
import { WireString } from "@/lib/wire";
import { claimFragment, parseClaimFragment, type ClaimCredential } from "./claim-qr";
import { inviteLinkPath } from "./invite-link-key";
import { parseJoinQrCode } from "./join-qr";

const SLOT = "dividimos.link-auth-handoff";
const MAX_AGE_MS = 30 * 60 * 1000;

export type LinkAuthHandoff = { kind: "invite"; token: string; linkKey: string }
  | { kind: "claim"; credential: ClaimCredential };
export type LinkAuthDestination = { kind: "invite"; token: string } | { kind: "claim" };

const LinkSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("invite"), token: WireString, linkKey: WireString }),
  z.object({
    kind: z.literal("claim"),
    credential: z.object({ token: WireString, linkKey: z.nullable(WireString) }),
  }),
]);

const HandoffRecordSchema = z.object({ version: z.literal(1), storedAt: JsNumber, link: z.unknown() });

function parseLink(value: unknown): LinkAuthHandoff | null {
  const parsed = LinkSchema.safeParse(value);
  if (!parsed.success) return null;
  const link = parsed.data;
  if (link.kind === "invite") {
    const invite = parseJoinQrCode(inviteLinkPath(link.token, link.linkKey));
    if (invite?.token === link.token && invite.linkKey === link.linkKey) {
      return { kind: "invite", token: link.token, linkKey: link.linkKey };
    }
    return null;
  }
  const c = link.credential;
  const fragment = claimFragment({ token: c.token, linkKey: c.linkKey });
  const credential = /\s/.test(fragment) ? null : parseClaimFragment(fragment);
  if (credential?.token === c.token && credential.linkKey === c.linkKey) return { kind: "claim", credential };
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
    const stored: unknown = JSON.parse(raw);
    const parsed = HandoffRecordSchema.safeParse(stored);
    if (!parsed.success) return null;
    const record = parsed.data;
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
