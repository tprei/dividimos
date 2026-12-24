export type ClaimMode = "per_unit" | "shared";

export function hasSeveralUnits(quantityMilliunits: number): boolean {
  return quantityMilliunits >= 2_000 && quantityMilliunits % 1_000 === 0;
}
