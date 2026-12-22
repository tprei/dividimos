import type { AssignmentRoomItem } from "@/types/assignment-room";

const nameList = new Intl.ListFormat("pt-BR");

const FEMININE_ENDINGS = [
  "a",
  "ã",
  "ção",
  "são",
  "dade",
  "gem",
  "as",
  "ãs",
  "ções",
  "sões",
  "dades",
  "gens",
];

function agreeWithItem(description: string): { plural: boolean; feminine: boolean } {
  const word = description.trim().split(/\s+/)[0].normalize("NFC").toLowerCase();
  return {
    plural: word.endsWith("s"),
    feminine: FEMININE_ENDINGS.some((ending) => word.endsWith(ending)),
  };
}

function paymentVerb(count: number): string {
  return count === 1 ? "paga" : "pagam";
}

function sharedParticiple(plural: boolean, feminine: boolean): string {
  if (feminine) return plural ? "compartilhadas" : "compartilhada";
  return plural ? "compartilhados" : "compartilhado";
}

function definiteArticle(plural: boolean, feminine: boolean): string {
  if (feminine) return plural ? "as" : "a";
  return plural ? "os" : "o";
}

/** Notice after an item switches to per-unit: the people who keep their ticks keep paying the same. */
export function switchedToPerUnitNotice(
  item: Pick<AssignmentRoomItem, "description">,
  keptNames: string[],
): string {
  const { plural } = agreeWithItem(item.description);
  const headline = `${item.description} ${plural ? "viraram" : "virou"} por unidade`;
  if (keptNames.length === 0) return `${headline}.`;
  return `${headline}; ${nameList.format(keptNames)} ${paymentVerb(keptNames.length)} o mesmo.`;
}

/** Notice after an item switches to shared: who pays more and who pays less, agreed with the item. */
export function switchedToSharedNotice(
  item: Pick<AssignmentRoomItem, "description">,
  moreNames: string[],
  lessNames: string[],
): string {
  const { plural, feminine } = agreeWithItem(item.description);
  const verb = plural ? "viraram" : "virou";
  const headline = `${item.description} ${verb} ${sharedParticiple(plural, feminine)}`;
  if (moreNames.length === 0 && lessNames.length === 0) return `${headline}.`;
  if (lessNames.length === 0) {
    return `${headline}: ${nameList.format(moreNames)} ${paymentVerb(moreNames.length)} mais.`;
  }
  if (moreNames.length === 0) {
    return `${headline}: ${nameList.format(lessNames)} ${paymentVerb(lessNames.length)} menos.`;
  }
  const more = `${nameList.format(moreNames)} ${paymentVerb(moreNames.length)} mais`;
  return `${headline}: ${more}; ${nameList.format(lessNames)}, menos.`;
}

/** Status line under the finished strip: who the host still waits for. */
export function stillChoosingStatus(stillNames: string[]): string {
  if (stillNames.length === 0) return "Todos já escolheram";
  if (stillNames.length === 1) return `Falta ${stillNames[0]}`;
  if (stillNames.length === 2) return `Faltam ${nameList.format(stillNames)}`;
  return `Faltam ${stillNames.length} pessoas`;
}

/** Accessible name of the finished strip: who has already chosen everything. */
export function finishedNames(names: string[]): string {
  if (names.length === 0) return "Ninguém escolheu ainda";
  return `Já escolheram: ${nameList.format(names)}`;
}

/** Host footer action while some items still have unowned capacity. */
export function reviewPendingLabel(count: number): string {
  return count === 1 ? "Revisar 1 pendência" : `Revisar ${count} pendências`;
}

/** Lead of the leftover review footer; call it only when at least one item is checked. */
export function leftoverSplitLead(checkedCount: number, listedCount: number): string {
  if (checkedCount === listedCount) {
    return listedCount === 1 ? "O item restante fica" : "Os itens restantes ficam";
  }
  return checkedCount === 1 ? "O item marcado fica" : "Os itens marcados ficam";
}

/** Notice when someone takes a listed leftover in full: the person, then the item, agreed with the item. */
export function leftoverClaimedNotice(
  name: string,
  item: Pick<AssignmentRoomItem, "description">,
): string {
  const { plural, feminine } = agreeWithItem(item.description);
  const verb = plural ? "sobraram" : "sobrou";
  return `${name} pegou ${definiteArticle(plural, feminine)} ${item.description} que ${verb}`;
}
