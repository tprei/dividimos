import { MAX_GUEST_DISPLAY_NAME_CODE_POINTS } from "@/ledger/domain/fact-codec";
import { nameAndNumber } from "@/people/domain/display-name";
import { foldForSearch } from "@/people/domain/person-search";

/**
 * The name a new guest is recorded by: the one typed, or "Ana 2" when the group already has an Ana. It is part of the
 * bill, so every phone shows the same one.
 */
export function newGuestName(typed: string, taken: readonly string[]): string {
  const names = taken.map(foldForSearch);
  const isTaken = (name: string) => names.includes(foldForSearch(name));
  const whole = [...typed.trim()].slice(0, MAX_GUEST_DISPLAY_NAME_CODE_POINTS).join("").trimEnd();
  const { name, number: typedNumber } = nameAndNumber(whole);
  // Two phones can add an Ana at the same moment. The second already shows as "Ana 2" there, so the next is "Ana 3".
  const sameName = names.filter((other) => other === foldForSearch(name)).length;
  const isShown = typedNumber !== null && Number(typedNumber) <= sameName;
  if (!isTaken(whole) && !isShown) return whole;
  const numbered = (number: number) => {
    const ending = ` ${number}`;
    const start = [...name].slice(0, MAX_GUEST_DISPLAY_NAME_CODE_POINTS - ending.length).join("");
    return `${start.trimEnd()}${ending}`;
  };
  let number = Math.max(2, sameName + 1);
  while (isTaken(numbered(number))) number += 1;
  return numbered(number);
}
