import type { ExampleSet } from "@/components/design/example";
import {
  ActivityCardSkeleton,
  BillCardSkeleton,
  ContactRowSkeleton,
  DashboardSkeleton,
  GroupRowSkeleton,
  ModalLoadingSkeleton,
  Skeleton,
} from "@/components/shared/skeleton";

export const skeletonExamples: ExampleSet = {
  slug: "skeleton",
  name: "Skeleton",
  group: "shared",
  source: "src/components/shared/skeleton.tsx",
  useWhen:
    "Use it while a list, a card or a page is loading, shaped like the content it will replace, and never for a read that failed or came back empty.",
  examples: [
    {
      id: "variants",
      title: "Pulse, shimmer, static",
      render: () => (
        <div className="flex flex-col gap-3">
          <Skeleton variant="pulse" className="h-4 w-48" />
          <Skeleton variant="shimmer" className="h-4 w-48" />
          <Skeleton variant="static" className="h-4 w-48" />
        </div>
      ),
    },
    {
      id: "rows",
      title: "List rows",
      render: () => (
        <div className="flex flex-col gap-3">
          <ContactRowSkeleton />
          <GroupRowSkeleton variant="pulse" />
        </div>
      ),
    },
    {
      id: "cards",
      title: "Cards and modal",
      render: () => (
        <div className="flex flex-col gap-3">
          <ActivityCardSkeleton variant="pulse" />
          <BillCardSkeleton />
          <ModalLoadingSkeleton />
        </div>
      ),
    },
    {
      id: "dashboard",
      title: "Dashboard page",
      frame: "screen",
      render: () => <DashboardSkeleton />,
    },
  ],
};
