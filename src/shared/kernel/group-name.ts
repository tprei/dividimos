import { CryptoError } from "./crypto-error";

const NAME_MIN_SCALARS = 1;
export const MAX_GROUP_NAME_SCALARS = 80;

export function clipGroupName(name: string): string {
  return Array.from(name).slice(0, MAX_GROUP_NAME_SCALARS).join("");
}

/**
 * The single canonical group-name rule. The sealed group profile and the web
 * push preview share it, so a previewed name is always a name the profile
 * itself could have carried.
 */
export function assertCanonicalGroupName(name: string): void {
  for (const char of name) {
    const code = char.codePointAt(0) ?? 0;
    if (code === 0 || (code >= 0xd800 && code <= 0xdfff)) {
      throw new CryptoError("malformed", "group name contains NUL or a lone surrogate");
    }
  }
  const scalars = Array.from(name.trim()).length;
  if (scalars < NAME_MIN_SCALARS || scalars > MAX_GROUP_NAME_SCALARS) {
    throw new CryptoError("malformed", "group name must be 1 to 80 trimmed scalars");
  }
}
