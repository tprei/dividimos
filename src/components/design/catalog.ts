import type { Example, ExampleSet } from "./example";
import { buttonExamples } from "@/components/ui/button.examples";
import { chipExamples } from "@/components/ui/chip.examples";
import { choiceChipExamples } from "@/components/ui/choice-chip.examples";
import { currencyInputExamples } from "@/components/ui/currency-input.examples";
import { dateFieldExamples } from "@/components/ui/date-field.examples";
import { inputExamples } from "@/components/ui/input.examples";
import { labelExamples } from "@/components/ui/label.examples";
import { segmentedControlExamples } from "@/components/ui/segmented-control.examples";
import { selectFieldExamples } from "@/components/ui/select-field.examples";
import { selectionMarkExamples } from "@/components/ui/selection-mark.examples";
import { switchExamples } from "@/components/ui/switch.examples";
import { moneyExamples } from "@/components/shared/money.examples";

export const CATALOG: readonly ExampleSet[] = [
  buttonExamples,
  chipExamples,
  choiceChipExamples,
  currencyInputExamples,
  dateFieldExamples,
  inputExamples,
  labelExamples,
  segmentedControlExamples,
  selectFieldExamples,
  selectionMarkExamples,
  switchExamples,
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
