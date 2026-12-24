import { rpc } from "@/shared/backend/rpc";
import type { UserProfile } from "@/people/domain/person";
import { decodeUserProfiles } from "@/people/infrastructure/profile-wire";

export function readUserBlocks(): Promise<UserProfile[]> {
  return rpc("get_user_blocks", {}, decodeUserProfiles);
}
