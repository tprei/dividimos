import type { GroupPerson } from "@/groups/domain/event-names";
import { GuestAvatar } from "@/people/ui/guest-avatar";
import { UserAvatar } from "@/people/ui/user-avatar";

/** A payer or recipient: guests keep their dashed outline. */
export function GroupPersonAvatar({ person }: { person: GroupPerson }) {
  if (person.isGuest) return <GuestAvatar id={person.id} name={person.name} size="sm" />;
  return <UserAvatar id={person.id} name={person.name} avatarUrl={person.avatarUrl} size="sm" isBot={person.isBot} />;
}
