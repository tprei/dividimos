import type { ExampleSet } from "@/shared/ui/example";
import { InviteButton } from "@/shared/ui/invite-button";

export const inviteButtonExamples: ExampleSet = {
  slug: "invite-button",
  name: "InviteButton",
  group: "shared",
  source: "src/shared/ui/invite-button.tsx",
  useWhen:
    "Use it for an invite that stands on its own, such as a screen action or the end of a person's row, and use a ghost Button when inviting is one entry of a menu.",
  examples: [
    { id: "idle", title: "Idle", render: () => <InviteButton /> },
    { id: "pending", title: "Pending", render: () => <InviteButton pending /> },
    { id: "primary", title: "Main action of the screen", render: () => <InviteButton primary /> },
  ],
};
