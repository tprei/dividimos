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
}: {
  id: string;
  person: RoomParticipantIdentity;
  size: "xs" | "sm" | "md";
  className?: string;
}) {
  const { displayName, avatarUrl, isGuest, erased } = person;
  if (isGuest && !erased) return <GuestAvatar id={id} name={displayName} size={size} className={className} />;
  return <UserAvatar id={id} name={displayName} avatarUrl={avatarUrl} size={size} className={className} />;
}
