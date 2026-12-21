import { Archive } from "lucide-react";
import type { ExampleSet } from "@/components/design/example";
import { UnreadBadge } from "@/components/shared/unread-badge";

function BadgedArchive({ count }: { count: number }) {
  return (
    <span className="relative flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
      <Archive className="size-5" aria-hidden="true" />
      <UnreadBadge count={count} />
    </span>
  );
}

export const unreadBadgeExamples: ExampleSet = {
  slug: "unread-badge",
  name: "UnreadBadge",
  group: "shared",
  source: "src/components/shared/unread-badge.tsx",
  useWhen: "Use it on a navigation or list icon to show how many items are unread, and not for totals, since it disappears at zero.",
  examples: [
    {
      id: "counts",
      title: "Counts up to 99+",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <BadgedArchive count={1} />
          <BadgedArchive count={12} />
          <BadgedArchive count={99} />
          <BadgedArchive count={120} />
        </div>
      ),
    },
    {
      id: "zero",
      title: "Zero hides badge",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <BadgedArchive count={0} />
        </div>
      ),
    },
    {
      id: "in-list",
      title: "Archive row",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <BadgedArchive count={3} />
          <span className="text-base font-medium">Arquivadas</span>
        </div>
      ),
    },
  ],
};
