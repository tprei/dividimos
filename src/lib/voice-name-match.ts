import { foldForSearch } from "@/lib/person-search";
import type { UserProfile } from "@/types";

export interface VoiceNameMatch {
  match: UserProfile | null;
  ranked: UserProfile[];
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

function tierOf(query: string, person: UserProfile): number {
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

export function matchSpokenName(spokenName: string, people: readonly UserProfile[]): VoiceNameMatch {
  const query = fold(spokenName).replace(/^@/, "").trim();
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
