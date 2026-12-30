import { isInviteSecret } from "@/groups/domain/invite-link-key";
import { credentialsFromInviteSecret } from "@/keys/infrastructure/invite-secret";
import { fromBase64Url } from "@/shared/kernel/bytes";

/** The token that joins and the key that opens the group, from the two halves of a link: its path and its `#`. */
export async function inviteLinkCredentials(token: string, linkKey: string): Promise<{ token: string; key: Uint8Array }> {
  if (isInviteSecret(linkKey)) return credentialsFromInviteSecret(linkKey);
  return { token, key: fromBase64Url(linkKey) };
}
