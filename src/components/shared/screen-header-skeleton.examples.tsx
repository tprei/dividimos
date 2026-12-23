import type { ExampleSet } from "@/components/design/example";
import { ScreenHeaderSkeleton } from "@/components/shared/screen-header-skeleton";

export const screenHeaderSkeletonExamples: ExampleSet = {
  slug: "screen-header-skeleton",
  name: "ScreenHeaderSkeleton",
  group: "shared",
  source: "src/components/shared/screen-header-skeleton.tsx",
  useWhen:
    "Use it at the top of a loading screen whose title is a person or a group we do not know yet, and use ScreenHeader when the title is fixed.",
  examples: [
    {
      id: "default",
      title: "Unknown person or group",
      frame: "screen",
      render: () => <ScreenHeaderSkeleton />,
    },
  ],
};
