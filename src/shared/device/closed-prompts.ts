import { z } from "zod/mini";
import type { ClosedPrompts, PromptKind } from "@/shared/kernel/prompt-kind";

const CLOSED_PROMPTS_KEY = "dividimos.prompts.closed";

const StoredClosedPrompts = z.object({
  notify: z.optional(z.number()),
  install: z.optional(z.number()),
});

const watchers = new Set<() => void>();

export function readClosedPromptsText(): string | null {
  try {
    return localStorage.getItem(CLOSED_PROMPTS_KEY);
  } catch {
    return null;
  }
}

export function decodeClosedPrompts(text: string | null): ClosedPrompts {
  if (text === null) return {};
  try {
    const stored = StoredClosedPrompts.safeParse(JSON.parse(text));
    return stored.success ? stored.data : {};
  } catch {
    return {};
  }
}

export function closePrompt(kind: PromptKind): void {
  const closed: ClosedPrompts = { ...decodeClosedPrompts(readClosedPromptsText()), [kind]: Date.now() };
  try {
    localStorage.setItem(CLOSED_PROMPTS_KEY, JSON.stringify(closed));
  } catch (error) {
    console.error("[prompts] could not remember a closed prompt:", error);
  }
  for (const watcher of watchers) watcher();
}

export function watchClosedPrompts(onChange: () => void): () => void {
  watchers.add(onChange);
  return () => watchers.delete(onChange);
}
