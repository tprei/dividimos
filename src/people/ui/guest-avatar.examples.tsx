import { GUEST_ANIMALS, guestLook } from "@/people/domain/guest-look";
import { GuestAvatar } from "@/people/ui/guest-avatar";
import { UserAvatar } from "@/people/ui/user-avatar";
import type { ExampleSet } from "@/shared/ui/example";

/** An example id for each animal, because the id is what chooses it. */
function oneOfEach(): string[] {
  const ids = new Map<string, string>();
  for (let n = 0; ids.size < GUEST_ANIMALS.length; n += 1) {
    const { animal } = guestLook(`guest-${n}`);
    if (!ids.has(animal)) ids.set(animal, `guest-${n}`);
  }
  return GUEST_ANIMALS.map((animal) => ids.get(animal) ?? animal);
}

const EVERY_ANIMAL = oneOfEach();

export const guestAvatarExamples: ExampleSet = {
  slug: "guest-avatar",
  name: "GuestAvatar",
  group: "shared",
  source: "src/people/ui/guest-avatar.tsx",
  useWhen:
    "Use it for people without an account, who are drawn as the animal their id chooses, and use UserAvatar for members.",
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
      id: "every-animal",
      title: "Every animal",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          {EVERY_ANIMAL.map((id) => (
            <GuestAvatar key={id} id={id} name="Convidado" />
          ))}
        </div>
      ),
    },
    {
      id: "every-animal-small",
      title: "Every animal at the smallest size",
      render: () => (
        <div className="flex flex-wrap items-center gap-2">
          {EVERY_ANIMAL.map((id) => (
            <GuestAvatar key={id} id={id} name="Convidado" size="xs" />
          ))}
        </div>
      ),
    },
  ],
};
