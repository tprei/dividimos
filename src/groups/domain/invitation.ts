import type { GroupProfileWire } from "./group-profile";

export interface InviteLink {
  groupId: string;
  token: string;
  expiresAt: string | null;
  maxUses: number | null;
}

export interface InvitePreview {
  memberCount: number | null;
  creatorName: string | null;
  valid: boolean;
  groupId: string | null;
  currentEpoch: number | null;
  sealedKeyring: string | null;
  profilePreview: GroupProfileWire | null;
}

export type LedgerClaimCapability =
  | { status: "not_found" }
  | { status: "already_claimed" }
  | {
      status: "ready";
      guestId: string;
      versionNo: number;
      groupId: string;
      currentEpoch: number;
      sealedKeyring: string;
      sealedPreview: string;
      /** The active bills that list the guest now. A database without migration 620 says neither this nor the next. */
      billCount?: number;
      /** Where in the ledger a bill or payment of theirs changed last. */
      changedAtSeq?: number;
    };

export type IssuedLedgerClaim = { token: string; expiresAt: string };

export type RevokedLedgerClaim = { guestId: string };
