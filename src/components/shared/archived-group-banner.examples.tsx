import type { ExampleSet } from "@/components/design/example";
import { ArchivedGroupBanner } from "@/components/shared/archived-group-banner";

export const archivedGroupBannerExamples: ExampleSet = {
  slug: "archived-group-banner",
  name: "ArchivedGroupBanner",
  group: "shared",
  source: "src/components/shared/archived-group-banner.tsx",
  useWhen:
    "The notice at the top of an archived group's screen, with the action to bring the group back; not for errors or for groups that were deleted.",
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
