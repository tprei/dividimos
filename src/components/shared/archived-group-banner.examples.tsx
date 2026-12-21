import type { ExampleSet } from "@/components/design/example";
import { ArchivedGroupBanner } from "@/components/shared/archived-group-banner";

export const archivedGroupBannerExamples: ExampleSet = {
  slug: "archived-group-banner",
  name: "ArchivedGroupBanner",
  group: "shared",
  source: "src/components/shared/archived-group-banner.tsx",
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
