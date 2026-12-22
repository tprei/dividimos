import type { ExampleSet } from "@/components/design/example";
import { SplitModeTag } from "@/components/shared/split-mode-tag";

export const splitModeTagExamples: ExampleSet = {
  slug: "split-mode-tag",
  name: "SplitModeTag",
  group: "shared",
  source: "src/components/shared/split-mode-tag.tsx",
  useWhen: "Use it wherever a receipt line or room item shows whether it is split per unit or shared.",
  examples: [
    {
      id: "labels",
      title: "Labels",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <SplitModeTag mode="per_unit" />
          <SplitModeTag mode="shared" />
        </div>
      ),
    },
    {
      id: "compact",
      title: "Small, tinted and icon only",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <SplitModeTag mode="per_unit" size="sm" tinted />
          <SplitModeTag mode="shared" size="sm" tinted />
          <SplitModeTag mode="per_unit" variant="icon" />
          <SplitModeTag mode="shared" variant="icon" />
        </div>
      ),
    },
  ],
};
