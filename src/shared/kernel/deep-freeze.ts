export function deepFreeze(value: unknown): void {
  if (!(value instanceof Object) || Object.isFrozen(value)) return;
  Object.freeze(value);
  for (const child of Object.values(value)) deepFreeze(child);
}
