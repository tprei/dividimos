import type { UserProfileWithKey } from "@/people/domain/account-key";
import { UserProfileWithKeySchema } from "@/people/infrastructure/account-key-wire";
import { RequestError } from "@/shared/kernel/request-error";
import { rememberContactKey } from "@/keys/application/trusted-keys";
import { pageLeavesSoFar, networkFailure } from "@/shared/backend/request-lifecycle";
import { decodeWire } from "@/shared/kernel/wire";
import * as z from "zod/mini";
import { currentSession } from "@/shared/backend/session";

export async function findPersonByHandle(
  handle: string,
  signal?: AbortSignal,
): Promise<UserProfileWithKey | null> {
  const session = currentSession();
  const requestedAt = pageLeavesSoFar();
  let response: Response;
  try {
    const url = `/api/users/lookup?handle=${encodeURIComponent(handle)}`;
    response = signal ? await fetch(url, { signal }) : await fetch(url);
  } catch (error) {
    if (signal?.aborted) throw error;
    throw networkFailure(error, requestedAt);
  }

  if (response.status === 404) return null;
  if (!response.ok) {
    throw new RequestError(response.status === 401 ? "unauthenticated" : "unknown", {
      cause: response.status,
    });
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch (error) {
    throw new RequestError("invalid_wire", { cause: error });
  }
  const decoded = decodeWire(z.object({ profile: UserProfileWithKeySchema }), body);
  if (!decoded.ok) {
    throw new RequestError("invalid_wire", { cause: decoded.issue });
  }
  rememberContactKey(decoded.value.profile.id, decoded.value.profile.key, session);
  return decoded.value.profile;
}
