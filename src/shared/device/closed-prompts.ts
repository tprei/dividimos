import * as z from "zod/mini";
import type { ClosedPrompts } from "@/shared/kernel/prompt-kind";

const CLOSED_PROMPTS_KEY = "dividimos.prompts.closed";

const StoredClosedPrompts = z.object({
  install: z.optional(z.number()),
  accounts: z.optional(
    z.record(
      z.string(),
      z.object({
        notify: z.optional(z.number()),
        accepted: z.optional(z.number()),
      }),
    ),
  ),
});

type StoredPrompts = z.infer<typeof StoredClosedPrompts>;

const watchers = new Set<() => void>();

export function readClosedPromptsText(): string | null {
  try {
    return localStorage.getItem(CLOSED_PROMPTS_KEY);
  } catch {
    return null;
  }
}

function decodeStored(text: string | null): StoredPrompts {
  if (text === null) return {};
  try {
    const stored = StoredClosedPrompts.safeParse(JSON.parse(text));
    return stored.success ? stored.data : {};
  } catch {
    return {};
  }
}

export function decodeClosedPrompts(text: string | null, accountId: string, subscribed: boolean): ClosedPrompts {
  const { install, accounts } = decodeStored(text);
  const account = accounts?.[accountId];
  return { install, notify: account?.notify ?? (subscribed ? account?.accepted : undefined) };
}

function remember(change: (stored: StoredPrompts) => StoredPrompts): void {
  const next = change(decodeStored(readClosedPromptsText()));
  try {
    localStorage.setItem(CLOSED_PROMPTS_KEY, JSON.stringify(next));
  } catch (error) {
    console.error("[prompts] could not remember a closed prompt:", error);
  }
  for (const watcher of watchers) watcher();
}

function rememberForAccount(accountId: string, answer: "notify" | "accepted"): void {
  remember((stored) => ({
    ...stored,
    accounts: { ...stored.accounts, [accountId]: { [answer]: Date.now() } },
  }));
}

export function closeNotifyPrompt(accountId: string): void {
  rememberForAccount(accountId, "notify");
}

export function acceptNotifyPrompt(accountId: string): void {
  rememberForAccount(accountId, "accepted");
}

export function closeInstallPrompt(): void {
  remember((stored) => ({ ...stored, install: Date.now() }));
}

export function watchClosedPrompts(onChange: () => void): () => void {
  watchers.add(onChange);
  return () => watchers.delete(onChange);
}
