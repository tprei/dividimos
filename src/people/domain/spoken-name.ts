import { foldForSearch } from "@/people/domain/person-search";
import type { Person } from "@/people/domain/person";

type Named = Pick<Person, "name" | "handle">;

export interface VoiceNameMatch<P extends Named> {
  match: P | null;
  ranked: P[];
  suggested: number;
}

const EXACT = 0;
const PREFIX = 1;
const CONTAINS = 2;
const REST = 3;
const FIRST_PERSON = new Set(["eu", "mim", "me", "comigo", "eu mesmo", "eu mesma"]);

function fold(text: string): string {
  return foldForSearch(text).replace(/\s+/g, " ");
}

function tierOf(query: string, person: Named): number {
  const name = fold(person.name);
  const handle = fold(person.handle);
  if (query === name || query === handle || query === name.split(" ")[0]) return EXACT;
  if (name.startsWith(query) || handle.startsWith(query)) return PREFIX;
  if (name.includes(query) || handle.includes(query)) return CONTAINS;
  return REST;
}

export function isFirstPersonMention(spokenName: string): boolean {
  return FIRST_PERSON.has(fold(spokenName).trim());
}

function queryOf(spokenName: string): string {
  return fold(spokenName).replace(/^@/, "").trim();
}

/** Their whole name, their first name or their handle. */
export function isCalled(spokenName: string, person: Named): boolean {
  const query = queryOf(spokenName);
  return query !== "" && tierOf(query, person) === EXACT;
}

export function matchSpokenName<P extends Named>(spokenName: string, people: readonly P[]): VoiceNameMatch<P> {
  const query = queryOf(spokenName);
  if (query === "") return { match: null, ranked: [...people], suggested: 0 };
  const scored = people.map((person, index) => ({ person, index, tier: tierOf(query, person) }));
  scored.sort((a, b) => a.tier - b.tier || a.index - b.index);
  const exact = scored.filter((entry) => entry.tier === EXACT);
  return {
    match: exact.length === 1 ? exact[0].person : null,
    ranked: scored.map((entry) => entry.person),
    suggested: scored.filter((entry) => entry.tier !== REST).length,
  };
}
