import { GuestAvatar } from "@/components/shared/guest-avatar";
import { UserAvatar } from "@/components/shared/user-avatar";
import type { GroupPerson } from "@/lib/ledger/group-names";

/** A payer or recipient: guests keep their dashed outline. */
export function GroupPersonAvatar({ person }: { person: GroupPerson }) {
  if (person.isGuest) return <GuestAvatar id={person.id} name={person.name} size="sm" />;
  return <UserAvatar id={person.id} name={person.name} avatarUrl={person.avatarUrl} size="sm" isBot={person.isBot} />;
}
