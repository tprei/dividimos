import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";
import mergeGroups from "./merge-groups.json";

// The named type/radius/shadow/paint aliases from globals.css register here as
// they land, so cn and the no-conflicting-utilities lint agree on slot
// ownership. Keep eslint-rules/dividimos.mjs reading the same JSON.
const twMerge = extendTailwindMerge(mergeGroups);

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
