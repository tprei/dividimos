import { GuestAvatar } from "@/people/ui/guest-avatar";
import { UserAvatar } from "@/people/ui/user-avatar";
import { cn } from "@/shared/ui/cn";

export interface AvatarStackPerson {
  id: string;
  name: string;
  handle?: string | null;
  avatarUrl: string | null;
  isGuest?: boolean;
}

export function AvatarStack({
  people,
  max = 3,
  size = "xs",
  surface = "card",
  label,
  className,
}: {
  people: AvatarStackPerson[];
  max?: number;
  size?: "xs" | "sm";
  surface?: "card" | "background" | "muted";
  label?: string;
  className?: string;
}) {
  const shown = people.slice(0, max);
  const hidden = people.length - shown.length;
  const shownNames = shown.map((person) => person.name).join(", ");
  const ring = cn("ring-2", {
    "bg-card ring-card": surface === "card",
    "bg-background ring-background": surface === "background",
    "bg-muted ring-muted": surface === "muted",
  });
  return (
    <div
      className={cn("flex -space-x-0.5", className)}
      aria-label={label ?? (hidden > 0 ? `${shownNames}, e mais ${hidden}` : shownNames)}
    >
      {shown.map((person) =>
        person.isGuest ? (
          <GuestAvatar key={person.id} id={person.id} name={person.name} size={size} className={ring} />
        ) : (
          <UserAvatar
            key={person.id}
            id={person.id}
            name={person.name}
            avatarUrl={person.avatarUrl}
            size={size}
            className={ring}
          />
        ),
      )}
      {hidden > 0 && (
        <span
          className={cn(
            "flex shrink-0 items-center justify-center rounded-full bg-muted font-semibold tabular-nums text-foreground",
            size === "xs" ? "size-6 text-2xs" : "size-8 text-xs",
            ring,
          )}
        >
          +{hidden}
        </span>
      )}
    </div>
  );
}
