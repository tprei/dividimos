import { ADJECTIVES, FEMININE_NOUNS, MASCULINE_NOUNS } from "./room-word-list";

/** The two words a host says out loud, spelled as they are read: "pudim" and "tenso". */
export interface RoomWords {
  first: string;
  second: string;
}

export const LETTERS_PER_WORD = 5;

export interface TypedWord {
  letters: string;
  /** The whole word, once no other starts with these letters. */
  word: string | null;
}

export interface TypedRoomWords {
  first: TypedWord;
  second: TypedWord;
}

type Gender = "masculine" | "feminine";

interface Entry {
  forms: Record<Gender, string>;
  spellings: readonly string[];
  /** Null for a word that takes the gender of the other one. */
  gender: Gender | null;
}

function entry(masculine: string, feminine: string, gender: Gender | null): Entry {
  return { forms: { masculine, feminine }, spellings: [lettersOf(masculine), lettersOf(feminine)], gender };
}

const NOUNS: readonly Entry[] = [
  ...MASCULINE_NOUNS.map((word) => entry(word, word, "masculine")),
  ...FEMININE_NOUNS.map((word) => entry(word, word, "feminine")),
];
const DESCRIPTIONS: readonly Entry[] = ADJECTIVES.map(({ masculine, feminine }) => entry(masculine, feminine, null));

const BY_START = new Map<string, Entry[]>();
for (const word of [...NOUNS, ...DESCRIPTIONS]) {
  const starts = word.spellings.flatMap((spelling) => Array.from(spelling, (_, index) => spelling.slice(0, index + 1)));
  for (const start of new Set(starts)) BY_START.set(start, [...(BY_START.get(start) ?? []), word]);
}

/** A word as it is typed: capitals, no accents, with one space for anything that is not a letter. */
export function lettersOf(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toUpperCase().replace(/[^A-Z]+/g, " ").trim();
}

/** Two nouns go together, and so do a noun and an adjective, in any order. */
function goTogether(one: Entry, other: Entry): boolean {
  return one !== other && (one.gender !== null || other.gender !== null);
}

interface Reading {
  letters: string;
  entry: Entry | null;
}

function readWord(letters: string, beside: Entry | null): Reading | null {
  if (letters === "") return { letters, entry: null };
  const matches = (BY_START.get(letters) ?? []).filter((word) => beside === null || goTogether(word, beside));
  if (matches.length === 0) return null;
  return { letters, entry: matches.length === 1 ? (matches[0] ?? null) : null };
}

/** Reads one letter at a time. A letter belongs to the first word while it still spells it. */
function readBoth(typed: string): { first: Reading; second: Reading | null } | null {
  let first: Reading = { letters: "", entry: null };
  let second: Reading | null = null;
  for (const letter of typed) {
    const longer: Reading | null = second === null && letter !== " " ? readWord(first.letters + letter, null) : null;
    if (longer !== null) {
      first = longer;
      continue;
    }
    if (first.entry === null || (letter === " " && second !== null)) return null;
    const letters: string = letter === " " ? "" : (second?.letters ?? "") + letter;
    second = readWord(letters, first.entry);
    if (second === null) return null;
  }
  return { first, second };
}

function formOf(word: Entry, beside: Entry | null): string {
  return word.forms[word.gender ?? beside?.gender ?? "masculine"];
}

function shown(reading: Reading | null, beside: Reading | null): TypedWord {
  if (reading === null) return { letters: "", word: null };
  return { letters: reading.letters, word: reading.entry && formOf(reading.entry, beside?.entry ?? null) };
}

/** Reads letters typed so far, with or without a space between the words, or null when no pair starts that way. */
export function readTypedWords(typed: string): TypedRoomWords | null {
  const both = readBoth(typed);
  return both && { first: shown(both.first, both.second), second: shown(both.second, both.first) };
}

export function finishedWords(typed: TypedRoomWords | null): RoomWords | null {
  if (!typed?.first.word || !typed.second.word) return null;
  return { first: typed.first.word, second: typed.second.word };
}

/** The pair in a text someone pasted or typed in a field, however it is accented, cased or spaced. */
export function parseRoomWords(text: string): RoomWords | null {
  return finishedWords(readTypedWords(lettersOf(text)));
}

export function roomWordsText({ first, second }: RoomWords): string {
  return `${first} ${second}`;
}

function baseOf(word: string): string {
  const letters = lettersOf(word);
  const known = readWord(letters, null)?.entry;
  if (!known) throw new RangeError("a room word is not on the list");
  return lettersOf(known.forms.masculine);
}

/** The same for both orders of a pair, since nobody remembers which word came first. */
export function roomWordsCode({ first, second }: RoomWords): string {
  return [baseOf(first), baseOf(second)].sort().join(" ");
}

function lettersToKnow(word: string): number {
  for (let length = 1; length < word.length; length += 1) {
    if (readWord(word.slice(0, length), null)?.entry) return length;
  }
  return word.length;
}

function onlyLeadsTo(typed: string, code: string): boolean {
  for (let length = 1; length <= typed.length; length += 1) {
    const typedWords = readTypedWords(typed.slice(0, length));
    const reached = finishedWords(typedWords);
    if (typedWords === null || (reached !== null && roomWordsCode(reached) !== code)) return false;
    if (length === typed.length) return reached !== null;
  }
  return false;
}

/**
 * Whether the pair opens its own room and no other on the way, in either order, wherever someone stops
 * writing the first word because it is already complete.
 */
export function isSafeToType(words: RoomWords): boolean {
  const code = roomWordsCode(words);
  const [one, other] = [lettersOf(words.first), lettersOf(words.second)];
  return [[one, other], [other, one]].every(([first = "", second = ""]) => {
    for (let stop = lettersToKnow(first); stop <= first.length; stop += 1) {
      if (!onlyLeadsTo(first.slice(0, stop) + second, code)) return false;
    }
    return true;
  });
}

/** Draws a pair, half of the time two nouns. `pick(count)` returns a random index below `count`. */
export function drawRoomWords(pick: (count: number) => number): RoomWords {
  for (;;) {
    const beside = pick(2) === 0 ? NOUNS : DESCRIPTIONS;
    const [noun, other] = [NOUNS[pick(NOUNS.length)], beside[pick(beside.length)]];
    if (noun === undefined || other === undefined) throw new RangeError("room words picked outside the list");
    const words = { first: formOf(noun, other), second: formOf(other, noun) };
    if (goTogether(noun, other) && isSafeToType(words)) return words;
  }
}
