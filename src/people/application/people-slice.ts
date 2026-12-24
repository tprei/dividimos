import type { Me, UserProfile } from "@/people/domain/person";

export interface PeopleState {
  me: Me | null;
  blockedUsers: UserProfile[];
}

export const initialPeople: PeopleState = {
  me: null,
  blockedUsers: [],
};
