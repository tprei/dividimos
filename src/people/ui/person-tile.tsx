"use client";

import { Check, Plus } from "lucide-react";
import { useId, type CSSProperties, type ReactNode } from "react";
import { GuestAvatar } from "@/people/ui/guest-avatar";
import { JOINING_TEXT, UserAvatar } from "@/people/ui/user-avatar";
import { haptics } from "@/shared/device/haptics";
import { cn } from "@/shared/ui/cn";

const TILE_CLASS =
  "flex w-full min-w-11 flex-col items-center gap-1 rounded-xl pt-1 pb-0.5 text-center outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 motion-safe:transition-transform motion-safe:active:scale-[0.97]";

const REM_PER_CHARACTER = 0.42;
const SMALLEST_COLUMN_REM = { sm: 3.875, md: 5 };
const WIDEST_COLUMN_REM = 11;

/** Android enlarges the text without enlarging `rem`, so the words get their own room there. */
const LARGE_TEXT_FACTOR = 1.5;

function columnRem(words: readonly string[], size: "sm" | "md", textScale: number): number {
  const longest = words.flatMap((text) => text.split(" ")).reduce((most, word) => Math.max(most, word.length), 0);
  const word = longest * REM_PER_CHARACTER * textScale + 0.25;
  return Math.min(WIDEST_COLUMN_REM, Math.max(SMALLEST_COLUMN_REM[size], word));
}

export interface PersonTileGridProps {
  /** Names the group for screen readers, such as "Quem pagou". */
  label: string;
  /** Every name and amount the tiles show. Columns grow so that none of them breaks or gets cut. */
  words: readonly string[];
  size?: "sm" | "md";
  children: ReactNode;
}

export function PersonTileGrid({ label, words, size = "md", children }: PersonTileGridProps) {
  const columns = {
    "--tile": `${columnRem(words, size, 1)}rem`,
    "--tile-large": `${columnRem(words, size, LARGE_TEXT_FACTOR)}rem`,
  } as CSSProperties;
  return (
    <ul
      aria-label={label}
      style={columns}
      className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,var(--tile)),1fr))] gap-x-1 gap-y-2 large-text:grid-cols-[repeat(auto-fill,minmax(min(100%,var(--tile-large)),1fr))]"
    >
      {children}
    </ul>
  );
}

export interface PersonTileProps {
  id: string;
  /** Full name, shown when the pointer rests on the tile. */
  name: string;
  /** Short name that already tells two people apart. */
  label: string;
  avatarUrl: string | null;
  isGuest: boolean;
  selected: boolean;
  /** Second line, such as the person's part. */
  detail?: string | null;
  /** Fades who is left out, for groups where everyone starts in. */
  fadesOut?: boolean;
  joining?: boolean;
  size?: "sm" | "md";
  onPress: () => void;
}

export function PersonTile({
  id,
  name,
  label,
  avatarUrl,
  isGuest,
  selected,
  detail,
  fadesOut = false,
  joining = false,
  size = "md",
  onPress,
}: PersonTileProps) {
  const detailId = useId();
  const joiningId = useId();
  const describedBy = [joining && joiningId, detail && detailId].filter(Boolean).join(" ");
  const out = fadesOut && !selected;
  return (
    <li className="min-w-0">
      <button
        type="button"
        aria-pressed={selected}
        aria-label={label}
        aria-describedby={describedBy || undefined}
        title={name}
        onClick={() => {
          haptics.selectionChanged();
          onPress();
        }}
        className={TILE_CLASS}
      >
        <span
          className={cn(
            "relative rounded-full p-0.5 ring-2 transition-shadow",
            selected && !isGuest ? "ring-primary" : "ring-transparent",
          )}
        >
          <span className={cn("block transition-opacity", out && "opacity-40")}>
            {isGuest ? (
              <GuestAvatar
                id={id}
                name={name}
                size={size}
                lit={selected}
                className={size === "sm" ? "-m-1 size-10" : "-m-1 size-13"}
              />
            ) : (
              <UserAvatar
                id={id}
                name={name}
                avatarUrl={avatarUrl}
                size={size}
                mark={joining ? "joining" : undefined}
              />
            )}
          </span>
          {joining && (
            <span id={joiningId} className="sr-only">
              {JOINING_TEXT}
            </span>
          )}
          {selected && size === "md" && (
            <span className="absolute -right-1 -bottom-0.5 flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground ring-2 ring-background">
              <Check aria-hidden="true" className="size-3" strokeWidth={3} />
            </span>
          )}
        </span>
        <span
          className={cn(
            "line-clamp-2 w-full leading-4 wrap-anywhere",
            size === "sm" ? "text-xs" : "text-sm",
            selected ? "font-semibold" : "font-medium",
            out && "text-muted-foreground",
          )}
        >
          {label}
        </span>
        {detail && (
          <span
            id={detailId}
            className={cn(
              "text-xs leading-4 whitespace-nowrap tabular-nums",
              selected ? "font-semibold" : "text-muted-foreground",
            )}
          >
            {detail}
          </span>
        )}
      </button>
    </li>
  );
}

export interface AddPersonTileProps {
  /** Text under the circle. */
  label: string;
  size?: "sm" | "md";
  icon?: ReactNode;
  /** What screen readers hear when the text alone is not enough. */
  actionLabel?: string;
  onPress: () => void;
}

/** The last tile of a group: brings in someone who is not in it yet. */
export function AddPersonTile({ label, size = "md", icon, actionLabel, onPress }: AddPersonTileProps) {
  return (
    <li className="min-w-0">
      <button type="button" aria-label={actionLabel} onClick={onPress} className={TILE_CLASS}>
        <span className="rounded-full p-0.5 ring-2 ring-transparent">
          <span
            className={cn(
              "flex items-center justify-center rounded-full border border-dashed border-muted-foreground/60 text-primary-text [&>svg]:size-4",
              size === "sm" ? "size-8" : "size-11",
            )}
          >
            {icon ?? <Plus aria-hidden="true" />}
          </span>
        </span>
        <span className={cn("w-full leading-4 font-medium", size === "sm" ? "text-xs" : "text-sm")}>{label}</span>
      </button>
    </li>
  );
}
