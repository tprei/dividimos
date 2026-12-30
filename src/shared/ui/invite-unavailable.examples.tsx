import type { ExampleSet } from "@/shared/ui/example";
import { InviteUnavailable } from "@/shared/ui/invite-unavailable";

const nothing = () => undefined;

export const inviteUnavailableExamples: ExampleSet = {
  slug: "invite-unavailable",
  name: "InviteUnavailable",
  group: "shared",
  source: "src/shared/ui/invite-unavailable.tsx",
  useWhen:
    "Use it when an invite link cannot be answered at all, and InviteScreen with its own title when the reason is about what the invite was to.",
  examples: [
    {
      id: "expired",
      title: "Expired, turned off or used up",
      frame: "screen",
      render: () => <InviteUnavailable problem="expired" signedIn={false} />,
    },
    {
      id: "incomplete",
      title: "Part of the link is missing",
      frame: "screen",
      render: () => <InviteUnavailable problem="incomplete" signedIn={false} />,
    },
    {
      id: "reopen",
      title: "Another account opened it",
      frame: "screen",
      render: () => <InviteUnavailable problem="reopen" signedIn onBack={nothing} />,
    },
    {
      id: "unreadable",
      title: "Cannot be read",
      frame: "screen",
      render: () => <InviteUnavailable problem="unreadable" signedIn onBack={nothing} />,
    },
  ],
};
