import type { ExampleSet } from "@/shared/ui/example";
import { GroupAvatar } from "@/groups/ui/profile/group-avatar";
import type { GroupAvatarEmoji } from "@/groups/domain/group-profile";

const emojiGroups: { id: string; emoji: GroupAvatarEmoji; name: string }[] = [
  { id: "g-casa", emoji: "🏠", name: "Casa" },
  { id: "g-happy-hour", emoji: "🍻", name: "Happy hour" },
  { id: "g-pizza", emoji: "🍕", name: "Pizza de sexta" },
  { id: "g-praia", emoji: "🏖️", name: "Praia" },
  { id: "g-viagem", emoji: "✈️", name: "Viagem Bahia" },
  { id: "g-pelada", emoji: "⚽", name: "Pelada" },
  { id: "g-aniversario", emoji: "🎉", name: "Aniversário da Ju" },
  { id: "g-gatos", emoji: "🐱", name: "Clube dos gatos" },
];

const formatura = "Viagem de formatura da turma de Direito";

export const groupAvatarExamples: ExampleSet = {
  slug: "group-avatar",
  name: "GroupAvatar",
  group: "shared",
  source: "src/groups/ui/profile/group-avatar.tsx",
  useWhen: "Use it for every group in lists, rows and headers, and never for a person, who gets a UserAvatar.",
  examples: [
    {
      id: "sizes",
      title: "Initials, four sizes",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <GroupAvatar name="Viagem Bahia" groupId="g-viagem" size="sm" />
          <GroupAvatar name="Churrasco do Léo" groupId="g-churrasco" size="md" />
          <GroupAvatar name="Casa da Praia" groupId="g-casa-praia" size="lg" />
          <GroupAvatar name="Viagem pra Paraty" groupId="g-paraty" size="xl" />
        </div>
      ),
    },
    {
      id: "emoji-sizes",
      title: "Emoji, three sizes",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <GroupAvatar name="Happy hour" groupId="g-happy-hour" size="sm" avatar={{ kind: "emoji", emoji: "🍻" }} />
          <GroupAvatar name="Happy hour" groupId="g-happy-hour" size="md" avatar={{ kind: "emoji", emoji: "🍻" }} />
          <GroupAvatar name="Happy hour" groupId="g-happy-hour" size="lg" avatar={{ kind: "emoji", emoji: "🍻" }} />
        </div>
      ),
    },
    {
      id: "emoji",
      title: "All emoji options",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          {emojiGroups.map((group) => (
            <GroupAvatar
              key={group.id}
              name={group.name}
              groupId={group.id}
              avatar={{ kind: "emoji", emoji: group.emoji }}
            />
          ))}
        </div>
      ),
    },
    {
      id: "long-name",
      title: "Long name initials",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <GroupAvatar name={formatura} groupId="g-formatura" size="md" />
          <GroupAvatar name={formatura} groupId="g-formatura" size="lg" />
        </div>
      ),
    },
  ],
};
