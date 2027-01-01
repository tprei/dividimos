"use client";

import { Check, Plus } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { GuestAvatar } from "@/people/ui/guest-avatar";
import { JOINING_TEXT, UserAvatar } from "@/people/ui/user-avatar";
import { haptics } from "@/shared/device/haptics";
import { cn } from "@/shared/ui/cn";
import { Skeleton } from "@/shared/ui/skeleton";

const TILE_CLASS =
  "flex w-full min-w-11 flex-col items-center gap-1 rounded-xl pt-1 pb-0.5 text-center outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 motion-safe:transition-transform motion-safe:active:scale-[0.97]";

const REM_PER_CHARACTER = 0.42;
const SMALLEST_COLUMN_REM = { sm: 3.875, md: 5 };
const WIDEST_COLUMN_REM = 11;

const INVITED_TEXT = "ainda não aceitou o convite";

/** Android enlarges the text without enlarging `rem`, so the words get their own room there. */
const LARGE_TEXT_FACTOR = 1.5;

const SAID_FOR_MS = 4000;
const FADE_MS = 200;

export interface SaidLine {
  text: string;
  leaving: boolean;
}

/** What a tap on a face said. It leaves by itself, because a refused tap changes nothing else to clear it. */
export function useTapNote(): { note: SaidLine | null; say: (text: string | null) => void } {
  const [note, setNote] = useState<SaidLine | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const say = useCallback((text: string | null) => {
    window.clearTimeout(timer.current);
    setNote(text === null ? null : { text, leaving: false });
    if (text === null) return;
    timer.current = window.setTimeout(() => {
      setNote({ text, leaving: true });
      timer.current = window.setTimeout(() => setNote(null), FADE_MS);
    }, SAID_FOR_MS);
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return { note, say };
}

/** The line under a group of faces. It keeps its height while empty, so saying something moves nothing. */
export function TapNote({ note, className }: { note: SaidLine | null; className?: string }) {
  return (
    <div
      className={cn(
        "mt-1 min-h-4 text-center text-xs leading-4 text-balance wrap-break-word text-muted-foreground",
        className,
      )}
    >
      {note && (
        <p
          key={note.text}
          role="status"
          className={cn(
            "transition-opacity duration-200 ease-out starting:opacity-0 motion-safe:transition-[opacity,translate] motion-safe:starting:-translate-y-1",
            note.leaving && "opacity-0",
          )}
        >
          {note.text}
        </p>
      )}
    </div>
  );
}

const SayContext = createContext<(text: string | null) => void>(() => {});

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
  const { note, say } = useTapNote();
  const columns = {
    "--tile": `${columnRem(words, size, 1)}rem`,
    "--tile-large": `${columnRem(words, size, LARGE_TEXT_FACTOR)}rem`,
  } as CSSProperties;
  return (
    <SayContext value={say}>
      <div className="group/tiles">
        <ul
          aria-label={label}
          style={columns}
          className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,var(--tile)),1fr))] gap-x-1 gap-y-2 large-text:grid-cols-[repeat(auto-fill,minmax(min(100%,var(--tile-large)),1fr))]"
        >
          {children}
        </ul>
        <TapNote note={note} className="hidden group-has-[[data-speaks]]/tiles:block" />
      </div>
    </SayContext>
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
  /** Second line, such as the person's part. Empty text keeps the line, so nothing moves when it comes back. */
  detail?: string | null;
  /** Fades who is left out, for groups where everyone starts in. */
  fadesOut?: boolean;
  joining?: boolean;
  /** Belongs to the group and has not accepted the invitation yet. Bringing them in says so under the faces. */
  invited?: boolean;
  /** Why they cannot be picked. They show faded, and a tap says it under the faces. */
  whyNot?: string;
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
  invited = false,
  whyNot,
  size = "md",
  onPress,
}: PersonTileProps) {
  const detailId = useId();
  const noteId = useId();
  const note = whyNot ?? [joining && JOINING_TEXT, invited && INVITED_TEXT].filter(Boolean).join(", ");
  const describedBy = [note && noteId, detail && detailId].filter(Boolean).join(" ");
  const out = whyNot !== undefined || (fadesOut && !selected);
  const say = useContext(SayContext);
  const press = () => {
    haptics.selectionChanged();
    if (whyNot !== undefined) {
      say(whyNot);
      return;
    }
    say(invited && !selected ? `${label} ${INVITED_TEXT}` : null);
    onPress();
  };
  return (
    <li className="min-w-0">
      <button
        type="button"
        aria-pressed={selected}
        aria-disabled={whyNot !== undefined || undefined}
        aria-label={label}
        aria-describedby={describedBy || undefined}
        data-speaks={whyNot !== undefined || invited || undefined}
        title={name}
        onClick={press}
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
          {note && (
            <span id={noteId} className="sr-only">
              {note}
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
        {detail !== undefined && detail !== null && (
          <span
            id={detailId}
            className={cn(
              "min-h-4 text-xs leading-4 whitespace-nowrap tabular-nums",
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

export function PersonTileSkeleton({ size = "md" }: { size?: "sm" | "md" }) {
  return (
    <li aria-hidden="true" className={TILE_CLASS}>
      <div className="p-0.5">
        <Skeleton className={cn("rounded-full", size === "sm" ? "size-8" : "size-11")} />
      </div>
      <div className="flex h-4 items-center">
        <Skeleton className="h-3 w-12" />
      </div>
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

/** Where the face goes for somebody who is not here yet. */
export function NewPersonCircle({ size = "md", icon }: { size?: "sm" | "md"; icon?: ReactNode }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full border border-dashed border-muted-foreground/60 text-primary-text [&>svg]:size-4",
        size === "sm" ? "size-8" : "size-11",
      )}
    >
      {icon ?? <Plus />}
    </span>
  );
}

/** The last tile of a group: brings in someone who is not in it yet. */
export function AddPersonTile({ label, size = "md", icon, actionLabel, onPress }: AddPersonTileProps) {
  const say = useContext(SayContext);
  const press = () => {
    say(null);
    onPress();
  };
  return (
    <li className="min-w-0">
      <button type="button" aria-label={actionLabel} onClick={press} className={TILE_CLASS}>
        <span className="rounded-full p-0.5 ring-2 ring-transparent">
          <NewPersonCircle size={size} icon={icon} />
        </span>
        <span className={cn("w-full leading-4 font-medium", size === "sm" ? "text-xs" : "text-sm")}>{label}</span>
      </button>
    </li>
  );
}
