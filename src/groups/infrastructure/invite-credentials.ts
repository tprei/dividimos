import type { ClaimCredential } from "@/groups/domain/claim-link";
import { isInviteSecret } from "@/groups/domain/invite-link-key";
import { credentialsFromGuestSecret, credentialsFromInviteSecret, type LinkCredentials } from "@/keys/infrastructure/invite-secret";
import { fromBase64Url } from "@/shared/kernel/bytes";

/** The token that joins and the key that opens the group, from the two halves of a link: its path and its `#`. */
export async function inviteLinkCredentials(token: string, linkKey: string): Promise<LinkCredentials> {
  if (isInviteSecret(linkKey)) return credentialsFromInviteSecret(linkKey);
  return { token, key: fromBase64Url(linkKey) };
}

/** The token that claims a guest's part and the key that opens it, or null for a link that carries no key. */
export async function claimLinkCredentials({ token, linkKey }: ClaimCredential): Promise<LinkCredentials | null> {
  if (linkKey === null) return null;
  if (token === null || isInviteSecret(linkKey)) return credentialsFromGuestSecret(linkKey);
  return { token, key: fromBase64Url(linkKey) };
}
