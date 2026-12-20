import type { ReactNode } from "react";

export type ExampleGroup = "primitives" | "shared";

export interface Example {
  id: string;
  title: string;
  render: () => ReactNode;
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

export function frameHref(ref: string): string {
  return `/design/frame?e=${encodeURIComponent(ref)}`;
}
