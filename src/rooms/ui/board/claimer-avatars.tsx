import { GuestInitials } from "@/people/ui/guest-avatar";
import { UserAvatar } from "@/people/ui/user-avatar";
import type { RoomClaimer } from "@/rooms/domain/room";

interface ClaimerAvatarsProps {
  claimers: RoomClaimer[];
  max?: number;
}

export function itemsWithOwnerText(ownedItemCount: number, itemCount: number): string {
  return `${ownedItemCount} de ${itemCount} ${itemCount === 1 ? "item" : "itens"} com dono`;
}

/**
 * Guests show their initials here. Their animal depends on everybody in the room, and a room's summary only lists
 * who marked something, so it could show another one.
 */
export function ClaimerAvatars({ claimers, max = 3 }: ClaimerAvatarsProps) {
  if (claimers.length === 0) return null;

  const shown = claimers.slice(0, max);
  const hidden = claimers.length - shown.length;
  const label = `Marcaram itens: ${claimers.map((claimer) => claimer.name).join(", ")}`;

  return (
    <span role="img" aria-label={label} className="flex shrink-0 -space-x-1">
      {shown.map(({ participantId, userId, name, avatarUrl }) =>
        userId === null ? (
          <GuestInitials
            key={participantId}
            id={participantId}
            name={name}
            size="xs"
            className="bg-card ring-2 ring-card"
          />
        ) : (
          <UserAvatar
            key={participantId}
            id={userId}
            name={name}
            avatarUrl={avatarUrl}
            size="xs"
            className="ring-2 ring-card"
          />
        ),
      )}
      {hidden > 0 && (
        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold tabular-nums text-foreground ring-2 ring-card">
          +{hidden}
        </span>
      )}
    </span>
  );
}
