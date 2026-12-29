import { describe, expect, it } from "vitest";
import { ADJECTIVES, FEMININE_NOUNS, MASCULINE_NOUNS } from "./room-word-list";
import {
  drawRoomWords,
  finishedWords,
  isSafeToType,
  lettersOf,
  parseRoomWords,
  readTypedWords,
  roomWordsCode,
  type RoomWords,
  roomWordsText,
} from "./room-words";

const NOUNS = [...MASCULINE_NOUNS, ...FEMININE_NOUNS];
const SPELLINGS = [
  ...NOUNS.map((noun) => [lettersOf(noun)]),
  ...ADJECTIVES.map(({ masculine, feminine }) => [lettersOf(masculine), lettersOf(feminine)]),
];
const pudimTenso = { first: "pudim", second: "tenso" };

function everyPair(): RoomWords[] {
  const described = [
    ...MASCULINE_NOUNS.flatMap((first) => ADJECTIVES.map(({ masculine }) => ({ first, second: masculine }))),
    ...FEMININE_NOUNS.flatMap((first) => ADJECTIVES.map(({ feminine }) => ({ first, second: feminine }))),
  ];
  const nouns = NOUNS.flatMap((first, index) => NOUNS.slice(index + 1).map((second) => ({ first, second })));
  return [...described, ...nouns];
}

function differentLetters(one: string, other: string): number {
  return Array.from(one).filter((letter, index) => letter !== other[index]).length;
}

function typing(typed: string) {
  const read = readTypedWords(typed);
  return read && [read.first.word ?? read.first.letters, read.second.word ?? read.second.letters];
}

describe("the word list", () => {
  it("has only words of five letters that are on the keyboard and are all pronounced", () => {
    for (const spelling of SPELLINGS.flat()) expect(spelling).toMatch(/^[A-GIJL-VXZ][A-JL-VXZ]{4}$/);
  });

  it("has no two words that one misheard letter would turn into each other", () => {
    const close = SPELLINGS.flatMap((forms, index) =>
      SPELLINGS.slice(index + 1).flatMap((others) =>
        forms.flatMap((form) => others.filter((other) => differentLetters(form, other) < 2).map((other) => `${form} ${other}`)),
      ),
    );
    expect(close).toEqual([]);
  });

  it.each([
    ["CE", "SE"],
    ["CI", "SI"],
    ["GE", "JE"],
    ["GI", "JI"],
    ["CH", "X"],
  ])("never has two words that start with the same sound, one with %s and one with %s", (one, other) => {
    const after = (start: string) => SPELLINGS.flat().filter((word) => word.startsWith(start)).map((word) => word[start.length]);
    expect(after(one).filter((letter) => after(other).includes(letter))).toEqual([]);
  });
});

describe("typing the words", () => {
  it("completes a word as soon as no other starts the same way", () => {
    expect(typing("P")).toEqual(["P", ""]);
    expect(typing("PU")).toEqual(["PU", ""]);
    expect(typing("PUD")).toEqual(["pudim", ""]);
    expect(typing("PUDTE")).toEqual(["pudim", "TE"]);
    expect(typing("PUDTEN")).toEqual(["pudim", "tenso"]);
  });

  it.each(["PUDIMTENSO", "PUDIM TENSO", "PUD TENSO", "PUDITENSO", "PUDTENSO", "TENSO PUDIM", "TENPUD"])(
    "opens the same room with %s",
    (typed) => {
      const words = finishedWords(readTypedWords(typed));
      expect(words && roomWordsCode(words)).toBe(roomWordsCode(pudimTenso));
    },
  );

  it("agrees an adjective with the noun beside it, whichever form or order is typed", () => {
    expect(typing("LHAMATENSO")).toEqual(["lhama", "tensa"]);
    expect(typing("TENSOLHAMA")).toEqual(["tensa", "lhama"]);
  });

  it.each(["K", "XZ", "PUDX", "PU TENSO", "TENSO LENTO", "PUDIM PUDIM", "PUDIM TENSO JA"])(
    "refuses %s, which starts no pair",
    (typed) => {
      expect(readTypedWords(typed)).toBeNull();
    },
  );
});

describe("a pasted pair", () => {
  it.each(["Pudim tenso", "  pudim-TENSO ", "tenso pudim"])("reads %j", (text) => {
    const words = parseRoomWords(text);
    expect(words && roomWordsCode(words)).toBe(roomWordsCode(pudimTenso));
  });

  it.each(["", "pudim", "https://www.dividimos.ai/room/1", "armj1_AAAA", "bom dia"])("ignores %j", (text) => {
    expect(parseRoomWords(text)).toBeNull();
  });
});

describe("drawing a pair", () => {
  it("has at least seventeen thousand pairs to draw from, each under its own code", () => {
    const pairs = everyPair().filter(isSafeToType);
    expect(pairs.length).toBeGreaterThan(17_000);
    expect(new Set(pairs.map(roomWordsCode)).size).toBe(pairs.length);
  });

  it("does not draw a pair whose words run into each other", () => {
    // After "pud", an I still spells "pudim", so "irado" could not start there.
    expect(isSafeToType({ first: "pudim", second: "irado" })).toBe(false);
    const pudim = NOUNS.indexOf("pudim");
    const adjective = (word: string) => ADJECTIVES.findIndex(({ masculine }) => masculine === word);
    const picks = [1, pudim, adjective("irado"), 1, pudim, adjective("tenso")];
    expect(roomWordsText(drawRoomWords(() => picks.shift() ?? 0))).toBe("pudim tenso");
  });
});
