export type PromptKind = "notify" | "install";

export type ClosedPrompts = Partial<Record<PromptKind, number>>;
