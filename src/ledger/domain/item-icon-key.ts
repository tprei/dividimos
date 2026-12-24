const ITEM_ICON_KEY_PATTERN = /^[a-z][a-z0-9_]{0,31}$/;

export function isItemIconKey(value: unknown): value is string {
  return typeof value === "string" && ITEM_ICON_KEY_PATTERN.test(value);
}
