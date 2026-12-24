/**
 * Account epoch for in-flight sync work. Every consumer that can publish into
 * the store after an await captures this before its request and re-checks it
 * before publishing, so a response belonging to a replaced account or a torn
 * down root is dropped instead of overwriting current data. Runtime only:
 * never persisted.
 */
let authGeneration = 0;
const authGenerationListeners = new Set<(generation: number) => void>();

export function getAuthGeneration(): number {
  return authGeneration;
}

export function onAuthGenerationChange(listener: (generation: number) => void): () => void {
  authGenerationListeners.add(listener);
  return () => {
    authGenerationListeners.delete(listener);
  };
}

export function advanceAuthGeneration(): number {
  authGeneration += 1;
  for (const listener of authGenerationListeners) listener(authGeneration);
  return authGeneration;
}
