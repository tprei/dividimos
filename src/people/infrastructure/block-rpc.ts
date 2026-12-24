import { rpc } from "@/lib/sync/client";
import type { UserProfile } from "@/people/domain/person";
import { decodeUserProfiles } from "@/people/infrastructure/profile-wire";

export function readUserBlocks(): Promise<UserProfile[]> {
  return rpc("get_user_blocks", {}, decodeUserProfiles);
}
