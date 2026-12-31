import { Button } from "@/shared/ui/button";
import type { ExampleSet } from "@/shared/ui/example";
import { InviteAnswer } from "@/shared/ui/invite-answer";
import { InviteExit, InviteFace, InviteScreen, InviteScreenSkeleton } from "@/shared/ui/invite-screen";

const nothing = () => undefined;

function ExampleFace({ initials, shape }: { initials: string; shape: "circle" | "group" }) {
  return (
    <InviteFace shape={shape}>
      <span className="flex size-22 items-center justify-center text-3xl font-bold text-primary-text">{initials}</span>
    </InviteFace>
  );
}

export const inviteScreenExamples: ExampleSet = {
  slug: "invite-screen",
  name: "InviteScreen",
  group: "shared",
  source: "src/shared/ui/invite-screen.tsx",
  useWhen:
    "Use it for every invite someone opens, to a group, a conversation, a room or a part of a bill, and leave the face out when the invite no longer works.",
  examples: [
    {
      id: "signed-out",
      title: "Group link, signed out",
      frame: "screen",
      render: () => (
        <InviteScreen
          face={<ExampleFace initials="VP" shape="group" />}
          title="Viagem pra Paraty"
          from="Ana Beatriz Souza te convidou pro grupo."
          actions={<Button size="lg">Entrar no grupo</Button>}
          about
        />
      ),
    },
    {
      id: "answer",
      title: "Conversation, inside the app",
      frame: "screen",
      render: () => (
        <InviteScreen
          face={<ExampleFace initials="AS" shape="circle" />}
          title="Ana Beatriz Souza"
          from="@ana quer conversar com você."
          actions={<InviteAnswer wide pending={false} onAccept={nothing} onDecline={nothing} />}
          onBack={nothing}
        />
      ),
    },
    {
      id: "failed",
      title: "Long names and a failed answer",
      frame: "screen",
      render: () => (
        <InviteScreen
          face={<ExampleFace initials="CI" shape="group" />}
          title="Churrasco de fim de ano da firma inteira"
          from="Maria Aparecida dos Santos Albuquerque te convidou pro grupo."
          error="Sem conexão. Você pode tentar de novo quando a internet voltar."
          actions={<Button size="lg">Entrar no grupo</Button>}
          onBack={nothing}
        />
      ),
    },
    {
      id: "unavailable",
      title: "No longer works",
      frame: "screen",
      render: () => (
        <InviteScreen
          title="Esse convite não vale mais"
          from="Peça um link novo a quem te convidou."
          actions={<InviteExit signedIn={false} />}
          about
        />
      ),
    },
    { id: "loading", title: "Opening", frame: "screen", render: () => <InviteScreenSkeleton about /> },
    {
      id: "loading-guest",
      title: "Opening one for a guest, whose own circle is the sun",
      frame: "screen",
      render: () => <InviteScreenSkeleton about ownCircle />,
    },
  ],
};
