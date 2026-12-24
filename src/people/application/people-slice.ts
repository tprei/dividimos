import type { Me, Person } from "@/people/domain/person";

export interface PeopleState {
  me: Me | null;
  blockedUsers: Person[];
}

export const initialPeople: PeopleState = {
  me: null,
  blockedUsers: [],
};
