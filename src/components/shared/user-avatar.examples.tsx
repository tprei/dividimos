import type { ExampleSet } from "@/components/design/example";
import { UserAvatar } from "@/components/shared/user-avatar";

const longName = "Maria Fernanda da Silva Vasconcelos";

export const userAvatarExamples: ExampleSet = {
  slug: "user-avatar",
  name: "UserAvatar",
  group: "shared",
  source: "src/components/shared/user-avatar.tsx",
  useWhen:
    "Use it for every person and bot shown in the app, never a square badge with initials, while guests get GuestAvatar and groups get GroupAvatar.",
  examples: [
    {
      id: "sizes",
      title: "Four sizes",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <UserAvatar id="u-luiza" name="Luiza Andrade" size="xs" />
          <UserAvatar id="u-luiza" name="Luiza Andrade" size="sm" />
          <UserAvatar id="u-luiza" name="Luiza Andrade" size="md" />
          <UserAvatar id="u-luiza" name="Luiza Andrade" size="lg" />
        </div>
      ),
    },
    {
      id: "bot",
      title: "Verified bot badge",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <UserAvatar id="u-dividimos" name="Dividimos" size="sm" isBot />
          <UserAvatar id="u-dividimos" name="Dividimos" size="md" isBot />
          <UserAvatar id="u-dividimos" name="Dividimos" size="lg" isBot />
        </div>
      ),
    },
    {
      id: "long-name",
      title: "Long name initials",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <UserAvatar id="u-maria" name={longName} size="md" />
          <UserAvatar id="u-maria" name={longName} size="lg" />
        </div>
      ),
    },
  ],
};
