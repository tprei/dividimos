export interface PersonRef {
  id: string;
  name: string;
  handle?: string | null;
  isGuest?: boolean;
}

export type DisplayNameStyle = "short" | "full";

export interface DisplayNameOptions {
  style: DisplayNameStyle;
  viewerId?: string;
  selfLabel?: string;
}

const PT_PARTICLES: Record<string, true> = {
  da: true,
  de: true,
  do: true,
  das: true,
  dos: true,
  e: true,
  "d'": true,
  "d’": true,
};

const segmenter = new Intl.Segmenter("pt-BR", { granularity: "grapheme" });

const LETTER = /(?![\u00AA\u00BA])\p{L}/u;
const NUMBER = /\p{N}/u;

function getGraphemes(text: string, pattern: RegExp): string[] {
  const graphemes: string[] = [];
  for (const item of segmenter.segment(text)) {
    if (pattern.test(item.segment)) {
      graphemes.push(item.segment);
    }
  }
  return graphemes;
}

function getLetterOrNumberGraphemes(text: string): string[] {
  return getGraphemes(text, /\p{L}|\p{N}/u);
}

function initialsFromTokens(tokens: readonly string[], pattern: RegExp): string {
  let surnameToken: string | undefined;
  for (let i = tokens.length - 1; i >= 1; i--) {
    if (PT_PARTICLES[tokens[i].toLowerCase()] !== true) {
      surnameToken = tokens[i];
      break;
    }
  }

  const firstGraphemes = getGraphemes(tokens[0], pattern);
  if (surnameToken === undefined) {
    return firstGraphemes.slice(0, 2).join("").toLocaleUpperCase("pt-BR");
  }
  return (firstGraphemes[0] + getGraphemes(surnameToken, pattern)[0]).toLocaleUpperCase("pt-BR");
}

export function initialsOf(name: string): string {
  if (!name || name.trim().length === 0) return "?";

  const withoutParens = name.replace(/\([^)]*\)/g, " ").trim();
  const normalized = (withoutParens.length > 0 ? withoutParens : name.trim()).normalize("NFC");

  const tokens = normalized.split(/[\s-]+/).filter((token) => token.length > 0);

  const letterTokens = tokens.filter((token) => LETTER.test(token));
  if (letterTokens.length > 0) return initialsFromTokens(letterTokens, LETTER);

  const numberTokens = tokens.filter((token) => NUMBER.test(token));
  if (numberTokens.length > 0) return initialsFromTokens(numberTokens, NUMBER);

  for (const item of segmenter.segment(normalized)) {
    if (/\p{Extended_Pictographic}|\p{Emoji_Presentation}|\p{Regional_Indicator}/u.test(item.segment)) {
      return item.segment;
    }
  }
  return "?";
}

/** "Ana Souza 2" is Ana Souza, number 2. The number tells guests with the same name apart, so no label drops it. */
export function nameAndNumber(name: string): { name: string; number: string | null } {
  const [, start, number] = /^(.*\S)\s+(\d{1,2})$/u.exec(name.trim()) ?? [];
  return start === undefined ? { name: name.trim(), number: null } : { name: start, number };
}

const withNumber = (label: string, number: string | null) => (number === null ? label : `${label} ${number}`);

export function firstNameOf(name: string): string {
  const { name: unnumbered, number } = nameAndNumber(name);
  if (unnumbered === UNREADABLE_PERSON_NAME) return name.trim();
  return withNumber(unnumbered.split(/\s+/)[0], number);
}

const nameList = new Intl.ListFormat("pt-BR", { style: "long", type: "conjunction" });

/** "Ana", "Ana e Bia", "Ana, Bia e mais 3". One hidden name is worth writing out. */
export function namesInLine(names: readonly string[], limit = 3): string {
  if (names.length <= limit) return nameList.format(names);
  return nameList.format([...names.slice(0, limit - 1), `mais ${names.length - limit + 1}`]);
}

/** The name a group created from these people gets when nobody types one: "Ana e Bia", "Ana, Bia +2". */
export function defaultGroupName(names: string[]): string {
  const firstNames = names.map(firstNameOf);
  if (firstNames.length === 0) return "";
  return firstNames.length <= 3
    ? firstNames.join(" e ")
    : `${firstNames.slice(0, 2).join(", ")} +${firstNames.length - 2}`;
}

export function idHash(id: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function avatarToneIndex(id: string): number {
  return idHash(id) % 8;
}

export function sentenceStart(label: string): string {
  if (label.length === 0) return "";
  const iterator = segmenter.segment(label)[Symbol.iterator]();
  const first = iterator.next();
  if (first.done) return "";
  const firstGrapheme = first.value.segment;
  return firstGrapheme.toLocaleUpperCase("pt-BR") + label.slice(firstGrapheme.length);
}

export const DELETED_TOMBSTONE_NAME = "Conta excluída";
export const UNREADABLE_PERSON_NAME = "Nome ilegível";

function disambiguateCollidingFullNames(colliding: readonly PersonRef[], taken: string[]): Map<string, string> {
  const assigned = new Map<string, string>();
  const areAllGuests = colliding.every((person) => person.isGuest);
  let ordinal = 1;

  for (const person of colliding) {
    const base = person.name.trim();
    if (person.handle && person.handle.trim().length > 0) {
      assigned.set(person.id, base + " (@" + person.handle.trim() + ")");
    } else if (person.isGuest && !areAllGuests) {
      assigned.set(person.id, base + " (convidado)");
    } else {
      const { name } = nameAndNumber(base);
      const numbered = () => (ordinal === 1 ? base : `${name} ${ordinal}`);
      while (ordinal > 1 && taken.some((label) => sameLabel(label, numbered()))) ordinal++;
      assigned.set(person.id, numbered());
      taken.push(numbered());
      ordinal++;
    }
  }

  const labelCounts = new Map<string, number>();
  for (const label of assigned.values()) {
    labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1);
  }

  for (const [label, count] of labelCounts) {
    if (count > 1) {
      let subOrdinal = 1;
      for (const person of colliding) {
        if (assigned.get(person.id) === label) {
          if (subOrdinal > 1) {
            assigned.set(person.id, label + " " + subOrdinal);
          }
          subOrdinal++;
        }
      }
    }
  }

  return assigned;
}

function sameLabel(a: string, b: string): boolean {
  return a.localeCompare(b, "pt-BR", { sensitivity: "base" }) === 0;
}

function groupByLabel(people: readonly PersonRef[], labelOf: (person: PersonRef) => string): PersonRef[][] {
  const groups: PersonRef[][] = [];
  for (const person of people) {
    const label = labelOf(person);
    const group = groups.find(([first]) => sameLabel(labelOf(first), label));
    if (group) group.push(person);
    else groups.push([person]);
  }
  return groups;
}

/** Numbers whoever has the same name, skipping the numbers other guests were recorded with. */
function fullLabels(people: readonly PersonRef[], taken: string[]): [string, string][] {
  return groupByLabel(people, (person) => person.name.trim()).flatMap((group) =>
    group.length === 1
      ? [[group[0].id, group[0].name.trim()] satisfies [string, string]]
      : [...disambiguateCollidingFullNames(group, taken)],
  );
}

/** "Ana S." from "Ana de Souza". The whole name when there is no last name to shorten. */
function firstNameAndInitial(name: string): string {
  const { name: unnumbered, number } = nameAndNumber(name);
  const tokens = unnumbered
    .normalize("NFC")
    .trim()
    .split(/[\s-]+/)
    .filter((token) => getLetterOrNumberGraphemes(token).length > 0);
  const lastName = tokens
    .slice(1)
    .reverse()
    .find((token) => PT_PARTICLES[token.toLowerCase()] !== true);
  if (lastName === undefined) return name.trim();
  const initial = getLetterOrNumberGraphemes(lastName)[0].toLocaleUpperCase("pt-BR");
  return withNumber(`${firstNameOf(unnumbered)} ${initial}.`, number);
}

function shortLabels(people: readonly PersonRef[], taken: string[]): [string, string][] {
  return groupByLabel(people, (person) => firstNameOf(person.name)).flatMap((group) => {
    if (group.length === 1) return [[group[0].id, firstNameOf(group[0].name)] satisfies [string, string]];
    const candidates = group.map((person) => ({ person, label: firstNameAndInitial(person.name) }));
    const isUnique = (label: string) => candidates.filter((other) => sameLabel(label, other.label)).length === 1;
    const unique = candidates.filter(({ label }) => isUnique(label));
    const repeated = candidates.filter(({ label }) => !isUnique(label));
    return [
      ...unique.map(({ person, label }): [string, string] => [person.id, label]),
      ...fullLabels(
        repeated.map(({ person }) => person),
        taken,
      ),
    ];
  });
}

export function displayNames(people: readonly PersonRef[], options: DisplayNameOptions): Map<string, string> {
  const { viewerId, selfLabel = "Você", style } = options;
  const result = new Map<string, string>();
  const others: PersonRef[] = [];
  const seenIds = new Set<string>();
  for (const person of people) {
    if (seenIds.has(person.id)) continue;
    seenIds.add(person.id);
    if (viewerId !== undefined && person.id === viewerId) result.set(person.id, selfLabel);
    else if (person.name === DELETED_TOMBSTONE_NAME) result.set(person.id, DELETED_TOMBSTONE_NAME);
    else if (nameAndNumber(person.name).name === UNREADABLE_PERSON_NAME) result.set(person.id, person.name.trim());
    else others.push(person);
  }
  const taken = others.flatMap(({ name }) => (style === "full" ? [name.trim()] : [name.trim(), firstNameOf(name)]));
  for (const [id, label] of style === "full" ? fullLabels(others, taken) : shortLabels(others, taken)) {
    result.set(id, label);
  }
  return result;
}
