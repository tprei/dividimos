import type { ExampleSet } from "@/components/design/example";
import { GuestAvatar } from "@/components/shared/guest-avatar";
import { UserAvatar } from "@/components/shared/user-avatar";

export const guestAvatarExamples: ExampleSet = {
  slug: "guest-avatar",
  name: "GuestAvatar",
  group: "shared",
  source: "src/components/shared/guest-avatar.tsx",
  useWhen:
    "Use GuestAvatar for people added to a bill without an account, so the dashed ring marks them apart from members; use UserAvatar for members.",
  examples: [
    {
      id: "sizes",
      title: "Four sizes",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <GuestAvatar id="g-bruno" name="Bruno Costa" size="xs" />
          <GuestAvatar id="g-bruno" name="Bruno Costa" size="sm" />
          <GuestAvatar id="g-bruno" name="Bruno Costa" size="md" />
          <GuestAvatar id="g-bruno" name="Bruno Costa" size="lg" />
        </div>
      ),
    },
    {
      id: "member-vs-guest",
      title: "Member beside guest",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <UserAvatar id="u-luiza" name="Luiza Andrade" />
          <GuestAvatar id="g-bruno" name="Bruno Costa" />
        </div>
      ),
    },
    {
      id: "long-name",
      title: "Long name initials",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <GuestAvatar id="g-maria" name="Maria Fernanda da Silva Vasconcelos" />
        </div>
      ),
    },
  ],
};
