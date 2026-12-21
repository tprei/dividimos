import type { ExampleSet } from "@/components/design/example";
import { AvatarStack } from "@/components/shared/avatar-stack";
import type { AvatarStackPerson } from "@/components/shared/avatar-stack";

const crew: AvatarStackPerson[] = [
  { id: "u-luiza", name: "Luiza Andrade", handle: "luiza", avatarUrl: null },
  { id: "u-nanda", name: "Nanda Prado", handle: "nanda", avatarUrl: null },
  { id: "g-bruno", name: "Bruno Costa", avatarUrl: null, isGuest: true },
];

const party: AvatarStackPerson[] = [
  ...crew,
  { id: "u-mari", name: "Mari Souza", handle: "mari", avatarUrl: null },
  { id: "u-joao", name: "João Teles", handle: "joao", avatarUrl: null },
];

export const avatarStackExamples: ExampleSet = {
  slug: "avatar-stack",
  name: "AvatarStack",
  group: "shared",
  source: "src/components/shared/avatar-stack.tsx",
  useWhen: "Use it to show in one compact row who is in a bill, a room or a group, and not for a single person or as a way to pick people.",
  examples: [
    {
      id: "default",
      title: "Three people",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <AvatarStack people={crew} />
        </div>
      ),
    },
    {
      id: "overflow",
      title: "Overflow count",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <AvatarStack people={party} />
        </div>
      ),
    },
    {
      id: "sizes",
      title: "Two sizes",
      render: () => (
        <div className="flex flex-col gap-3">
          <AvatarStack people={crew} size="xs" />
          <AvatarStack people={party} size="sm" />
        </div>
      ),
    },
    {
      id: "surfaces",
      title: "Ring per surface",
      render: () => (
        <div className="flex flex-col gap-3">
          <div className="flex items-center rounded-xl bg-card p-3 ring-1 ring-border">
            <AvatarStack people={crew} surface="card" />
          </div>
          <div className="flex items-center rounded-xl bg-background p-3 ring-1 ring-border">
            <AvatarStack people={crew} surface="background" />
          </div>
          <div className="flex items-center rounded-xl bg-muted p-3">
            <AvatarStack people={crew} surface="muted" />
          </div>
        </div>
      ),
    },
  ],
};
