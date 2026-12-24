import type { ReactNode } from "react";
import type { ResolvedTheme } from "@/shared/device/theme";

export type ExampleGroup = "primitives" | "shared";

export interface Example {
  id: string;
  title: string;
  render: () => ReactNode;
  frame?: "screen";
}

export interface ExampleSet {
  slug: string;
  name: string;
  group: ExampleGroup;
  source: string;
  useWhen: string;
  examples: readonly Example[];
}

export function exampleRef(set: ExampleSet, example: Example): string {
  return `${set.slug}/${example.id}`;
}

export function frameHref(ref: string, theme?: ResolvedTheme): string {
  const href = `/design/frame?e=${encodeURIComponent(ref)}`;
  return theme ? `${href}&theme=${theme}` : href;
}
