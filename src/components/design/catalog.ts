import type { Example, ExampleSet } from "./example";
import { buttonExamples } from "@/components/ui/button.examples";
import { chipExamples } from "@/components/ui/chip.examples";
import { segmentedControlExamples } from "@/components/ui/segmented-control.examples";
import { moneyExamples } from "@/components/shared/money.examples";

export const CATALOG: readonly ExampleSet[] = [
  buttonExamples,
  chipExamples,
  segmentedControlExamples,
  moneyExamples,
];

export interface FoundExample {
  set: ExampleSet;
  example: Example;
}

export function findExample(ref: string): FoundExample | null {
  for (const set of CATALOG) {
    for (const example of set.examples) {
      if (`${set.slug}/${example.id}` === ref) return { set, example };
    }
  }
  return null;
}
