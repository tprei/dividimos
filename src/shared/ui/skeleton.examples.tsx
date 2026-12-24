import type { ExampleSet } from "@/shared/ui/example";
import {
  ActivityCardSkeleton,
  BillCardSkeleton,
  ContactRowSkeleton,
  DashboardSkeleton,
  GroupRowSkeleton,
  ModalLoadingSkeleton,
  Skeleton,
} from "@/shared/ui/skeleton";

export const skeletonExamples: ExampleSet = {
  slug: "skeleton",
  name: "Skeleton",
  group: "shared",
  source: "src/shared/ui/skeleton.tsx",
  useWhen:
    "Use it while a list, a card or a page is loading, shaped like the content it will replace, and never for a read that failed or came back empty.",
  examples: [
    {
      id: "variants",
      title: "Loading, and holding still",
      render: () => (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-4 w-48" />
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
          <GroupRowSkeleton />
        </div>
      ),
    },
    {
      id: "cards",
      title: "Cards and modal",
      render: () => (
        <div className="flex flex-col gap-3">
          <ActivityCardSkeleton />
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
