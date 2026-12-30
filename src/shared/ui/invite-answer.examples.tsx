import type { ExampleSet } from "@/shared/ui/example";
import { InviteAnswer } from "@/shared/ui/invite-answer";

const nothing = () => undefined;

export const inviteAnswerExamples: ExampleSet = {
  slug: "invite-answer",
  name: "InviteAnswer",
  group: "shared",
  source: "src/shared/ui/invite-answer.tsx",
  useWhen:
    "Use it wherever someone answers an invite to a group or a conversation, in a list or on the invite's own screen.",
  examples: [
    {
      id: "row",
      title: "In a list",
      render: () => (
        <InviteAnswer invite="grupo Viagem pra Paraty" pending={false} onAccept={nothing} onDecline={nothing} />
      ),
    },
    {
      id: "wide",
      title: "On the invite's own screen",
      render: () => <InviteAnswer wide pending={false} onAccept={nothing} onDecline={nothing} />,
    },
    {
      id: "disabled",
      title: "Another invite is being answered",
      render: () => (
        <InviteAnswer invite="conversa com Ana" pending={false} disabled onAccept={nothing} onDecline={nothing} />
      ),
    },
  ],
};
