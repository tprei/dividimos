import { GuestAvatar } from "@/components/shared/guest-avatar";
import { UserAvatar } from "@/components/shared/user-avatar";

interface RoomParticipantIdentity {
  displayName: string;
  avatarUrl: string | null;
  isGuest: boolean;
  erased: boolean;
}

export function RoomParticipantAvatar({ id, person, size }: {
  id: string;
  person: RoomParticipantIdentity;
  size: "xs" | "sm" | "md";
}) {
  const { displayName, avatarUrl, isGuest, erased } = person;
  if (isGuest && !erased) return <GuestAvatar id={id} name={displayName} size={size} />;
  return <UserAvatar id={id} name={displayName} avatarUrl={avatarUrl} size={size} />;
}
