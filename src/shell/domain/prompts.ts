export type PromptKind = "notify" | "install";

export type ClosedPrompts = Partial<Record<PromptKind, number>>;

const KINDS: readonly PromptKind[] = ["notify", "install"];
const QUIET_MS = 30 * 24 * 60 * 60 * 1000;

export function nextPrompt(
  available: Record<PromptKind, boolean>,
  closed: ClosedPrompts,
  now: number,
): PromptKind | null {
  const quiet = KINDS.some((kind) => {
    const closedAt = closed[kind];
    return closedAt !== undefined && now - closedAt < QUIET_MS;
  });
  if (quiet) return null;
  const [first] = KINDS.filter((kind) => available[kind]).sort((a, b) => (closed[a] ?? 0) - (closed[b] ?? 0));
  return first ?? null;
}
