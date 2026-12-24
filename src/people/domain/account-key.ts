import type { Person } from "@/people/domain/person";

/** The account's active key material, bytea fields as `\\x…` hex. */
export interface ActiveAccountKey {
  generation: number;
  identityPublicKey: string;
  encryptionPublicKey: string;
  endorsement: string | null;
}

/** Lookup result: profile plus the active key so an inviter can wrap before sharing a group. */
export interface UserProfileWithKey extends Person {
  key: ActiveAccountKey | null;
}
