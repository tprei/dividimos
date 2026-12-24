import type { ExampleSet } from "@/shared/ui/example";
import { ArchivedGroupBanner } from "@/groups/ui/archived-group-banner";

export const archivedGroupBannerExamples: ExampleSet = {
  slug: "archived-group-banner",
  name: "ArchivedGroupBanner",
  group: "shared",
  source: "src/groups/ui/archived-group-banner.tsx",
  useWhen:
    "Use it at the top of an archived group's screen, where it offers to bring the group back, and not for errors or for groups that were deleted.",
  examples: [
    {
      id: "group",
      title: "Archived group",
      render: () => <ArchivedGroupBanner groupId="grupo-exemplo" kind="group" />,
    },
    {
      id: "conversation",
      title: "Archived conversation",
      render: () => <ArchivedGroupBanner groupId="conversa-exemplo" kind="conversation" />,
    },
  ],
};
