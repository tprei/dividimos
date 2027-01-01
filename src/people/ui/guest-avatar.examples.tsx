import { GUEST_ANIMALS, guestLook } from "@/people/domain/guest-look";
import { GuestAvatar, GuestInitials } from "@/people/ui/guest-avatar";
import { UserAvatar } from "@/people/ui/user-avatar";
import { Button } from "@/shared/ui/button";
import type { ExampleSet } from "@/shared/ui/example";
import { InviteScreen } from "@/shared/ui/invite-screen";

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
    "Use it for people without an account, who are the animal their id chooses inside a broken circle, and use UserAvatar for members.",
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
      id: "picked",
      title: "Picked, partly picked and left out",
      render: () => (
        <div className="flex flex-wrap items-center gap-4">
          <GuestAvatar id="g-bruno" name="Bruno Costa" />
          <GuestAvatar id="g-bruno" name="Bruno Costa" lit />
          <GuestAvatar id="g-bruno" name="Bruno Costa" lit={{ startDegrees: 0, sweepDegrees: 120 }} />
          <GuestAvatar id="g-bruno" name="Bruno Costa" className="opacity-40" />
        </div>
      ),
    },
    {
      id: "invite",
      title: "On an invite, where the broken circle is the sun",
      frame: "screen",
      render: () => (
        <InviteScreen
          face={<GuestAvatar id="g-bruno" name="Bruno Costa" size="lg" lit className="size-26" />}
          ownCircle
          title="Floripa 2027"
          from="Convite pra Bruno"
          actions={<Button size="lg">Entrar pra confirmar</Button>}
          about
        />
      ),
    },
    {
      id: "initials",
      title: "Initials where the animal is not known",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <GuestInitials id="g-bruno" name="Bruno Costa" size="xs" />
          <GuestInitials id="g-bruno" name="Bruno Costa" size="sm" />
          <UserAvatar id="u-luiza" name="Luiza Andrade" size="xs" />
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
