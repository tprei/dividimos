import type { ExampleSet } from "@/shared/ui/example";
import { ScreenHeaderSkeleton } from "@/shared/ui/screen-header-skeleton";

export const screenHeaderSkeletonExamples: ExampleSet = {
  slug: "screen-header-skeleton",
  name: "ScreenHeaderSkeleton",
  group: "shared",
  source: "src/shared/ui/screen-header-skeleton.tsx",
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
