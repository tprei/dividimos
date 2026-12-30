import { inviteCode, isInviteSecret } from "@/groups/domain/invite-link-key";
import { credentialsFromInviteSecret } from "@/keys/infrastructure/invite-secret";
import { fromBase64Url } from "@/shared/kernel/bytes";
import { RequestError } from "@/shared/kernel/request-error";

/**
 * The token that joins and the key that opens the group, from the two halves of a link: its path and its `#`.
 * A short link's secret makes the token by itself, so a path with another link's code would show one group and join
 * another. Such a link is refused.
 */
export async function inviteLinkCredentials(pathToken: string, linkKey: string): Promise<{ token: string; key: Uint8Array }> {
  if (!isInviteSecret(linkKey)) return { token: pathToken, key: fromBase64Url(linkKey) };
  const credentials = await credentialsFromInviteSecret(linkKey);
  if (inviteCode(credentials.token) !== pathToken) throw new RequestError("invalid_link");
  return credentials;
}
