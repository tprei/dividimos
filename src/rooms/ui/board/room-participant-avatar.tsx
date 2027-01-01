import { GuestAvatar } from "@/people/ui/guest-avatar";
import { UserAvatar } from "@/people/ui/user-avatar";

interface RoomParticipantIdentity {
  displayName: string;
  avatarUrl: string | null;
  isGuest: boolean;
  erased: boolean;
}

export function RoomParticipantAvatar({
  id,
  person,
  size,
  className,
  lit,
}: {
  id: string;
  person: RoomParticipantIdentity;
  size: "xs" | "sm" | "md";
  className?: string;
  /** Turns a guest's circle amber. A member gets a ring from whoever draws them. */
  lit?: boolean;
}) {
  const { displayName, avatarUrl, isGuest, erased } = person;
  if (isGuest && !erased) {
    return <GuestAvatar id={id} name={displayName} size={size} lit={lit} className={className} />;
  }
  return <UserAvatar id={id} name={displayName} avatarUrl={avatarUrl} size={size} className={className} />;
}
