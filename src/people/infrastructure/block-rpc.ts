import { rpc } from "@/shared/backend/rpc";
import type { Person } from "@/people/domain/person";
import { decodeUserProfiles } from "@/people/infrastructure/profile-wire";

export function readUserBlocks(): Promise<Person[]> {
  return rpc("get_user_blocks", {}, decodeUserProfiles);
}
