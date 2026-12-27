
const nameList = new Intl.ListFormat("pt-BR");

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
