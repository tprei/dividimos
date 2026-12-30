import type { GroupPerson } from "@/groups/domain/event-names";
import { GuestAvatar } from "@/people/ui/guest-avatar";
import { UserAvatar } from "@/people/ui/user-avatar";

interface GroupPersonAvatarProps {
  person: GroupPerson;
  size?: "xs" | "sm";
  className?: string;
}

/** A payer or recipient: guests keep their dashed outline. */
export function GroupPersonAvatar({ person, size = "sm", className }: GroupPersonAvatarProps) {
  if (person.isGuest) return <GuestAvatar id={person.id} name={person.name} size={size} className={className} />;
  return (
    <UserAvatar
      id={person.id}
      name={person.name}
      avatarUrl={person.avatarUrl}
      size={size}
      isBot={person.isBot}
      className={className}
    />
  );
}
