"use client";

import { useId, type ReactNode } from "react";
import { namesInLine } from "@/people/domain/display-name";
import { UserAvatar } from "@/people/ui/user-avatar";
import type { OpenRoom, RoomClaimer } from "@/rooms/domain/room";
import { ClaimerAvatars } from "@/rooms/ui/board/claimer-avatars";
import { haptics } from "@/shared/device/haptics";
import { Button } from "@/shared/ui/button";
import { Money } from "@/shared/ui/money";

const MOST_NAMES = 3;

type ReadableRoom = Extract<OpenRoom, { locked: false }>;

interface OpenRoomEntryProps {
  room: ReadableRoom;
  names: ReadonlyMap<string, string>;
  pending: boolean;
  disabled: boolean;
  onOpen: () => void;
}

export function claimerPersonId({ userId, participantId }: RoomClaimer): string {
  return userId ?? participantId;
}

function claimersToShow({ claimers, host }: ReadableRoom): RoomClaimer[] {
  return claimers.some((claimer) => claimer.userId !== host.id) ? claimers : [];
}

function hostNews({ host }: ReadableRoom, names: ReadonlyMap<string, string>): string {
  return `${names.get(host.id) ?? host.name} abriu`;
}

function MarkedBy({ claimers, names }: { claimers: RoomClaimer[]; names: ReadonlyMap<string, string> }) {
  const named = claimers.length <= MOST_NAMES;
  const who = named
    ? namesInLine(claimers.map((claimer) => names.get(claimerPersonId(claimer)) ?? claimer.name))
    : `${claimers.length} pessoas`;
  return (
    <div className="mt-2 flex items-center gap-2 text-sm leading-5 text-muted-foreground [grid-area:marked] @max-[13rem]:flex-wrap @min-[28rem]:mt-1">
      <span aria-hidden={named} className="flex">
        <ClaimerAvatars claimers={claimers} max={MOST_NAMES} />
      </span>
      <span className="min-w-0 wrap-break-word">
        {who} já {claimers.length === 1 ? "marcou" : "marcaram"}
      </span>
    </div>
  );
}

function OpenRoomButton({
  titleId,
  variant,
  size,
  className,
  pending,
  disabled,
  onOpen,
  children,
}: {
  titleId: string;
  variant?: "outline";
  size: "sm" | "lg";
  className: string;
  pending: boolean;
  disabled: boolean;
  onOpen: () => void;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <Button
      id={id}
      aria-labelledby={`${id} ${titleId}`}
      variant={variant}
      size={size}
      className={className}
      pending={pending}
      pendingLabel="Abrindo…"
      disabled={disabled}
      onClick={() => {
        haptics.tap();
        onOpen();
      }}
    >
      {children}
    </Button>
  );
}

const STACKED =
  "grid-cols-[auto_minmax(0,1fr)] [grid-template-areas:'face_news'_'face_title'_'face_total'_'face_marked'_'open_open']";
const PHONE =
  "@min-[16rem]:grid-cols-[auto_minmax(0,1fr)_auto] @min-[16rem]:[grid-template-areas:'face_news_total'_'face_title_title'_'face_marked_marked'_'open_open_open']";
const WIDE =
  "@min-[28rem]:grid-cols-[auto_auto_minmax(0,1fr)_auto] @min-[28rem]:[grid-template-areas:'face_news_news_open'_'face_title_title_open'_'face_total_marked_open']";

export function RoomToMark({ room, names, pending, disabled, onOpen }: OpenRoomEntryProps) {
  const titleId = useId();
  const claimers = claimersToShow(room);
  return (
    <div role="group" aria-labelledby={titleId} className="@container bg-primary/10">
      <div className={`grid p-4 ${STACKED} ${PHONE} ${WIDE}`}>
        <span className="mr-3 self-start [grid-area:face] @max-[13rem]:hidden">
          <UserAvatar id={room.host.id} name={room.host.name} avatarUrl={room.host.avatarUrl} isBot={room.host.isBot} />
        </span>
        <p className="text-sm leading-5 font-semibold wrap-break-word text-muted-foreground [grid-area:news]">
          {hostNews(room, names)}
        </p>
        <p id={titleId} className="text-lg leading-6 font-bold text-pretty wrap-break-word [grid-area:title]">
          {room.title}
        </p>
        <Money
          cents={room.totalCents}
          size="sm"
          className="mt-1 [grid-area:total] @min-[16rem]:mt-0 @min-[16rem]:ml-3 @min-[28rem]:mt-1.5 @min-[28rem]:mr-3 @min-[28rem]:ml-0"
        />
        {claimers.length > 0 && <MarkedBy claimers={claimers} names={names} />}
        <OpenRoomButton
          titleId={titleId}
          size="lg"
          className="mt-4 h-auto min-h-11 py-2 whitespace-normal [grid-area:open] @min-[28rem]:mt-0 @min-[28rem]:ml-4 @min-[28rem]:self-center @min-[28rem]:px-6"
          pending={pending}
          disabled={disabled}
          onOpen={onOpen}
        >
          Marcar meus itens
        </OpenRoomButton>
      </div>
    </div>
  );
}

export function RoomRow({
  room,
  names,
  pending,
  disabled,
  onOpen,
  action,
}: OpenRoomEntryProps & { action: "mark" | "view" }) {
  const titleId = useId();
  return (
    <div role="group" aria-labelledby={titleId} className="@container">
      <div className="flex flex-col gap-3 p-4 @min-[18rem]:flex-row @min-[18rem]:items-center">
        <div className="flex min-w-0 flex-1">
          <span className="mr-3 @max-[13rem]:hidden">
            <UserAvatar
              id={room.host.id}
              name={room.host.name}
              avatarUrl={room.host.avatarUrl}
              isBot={room.host.isBot}
              size="sm"
            />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm leading-5 wrap-break-word text-muted-foreground">{hostNews(room, names)}</p>
            <p id={titleId} className="text-base leading-5 font-semibold text-pretty wrap-break-word">
              {room.title}
            </p>
            <div className="mt-1 flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1">
              <Money cents={room.totalCents} size="sm" className="font-normal" />
              <ClaimerAvatars claimers={claimersToShow(room)} />
            </div>
          </div>
        </div>
        <OpenRoomButton
          titleId={titleId}
          variant="outline"
          size="sm"
          className="w-full min-w-29 @min-[18rem]:w-auto"
          pending={pending}
          disabled={disabled}
          onOpen={onOpen}
        >
          {action === "mark" ? (
            <span>
              Marcar<span className="sr-only"> meus itens</span>
            </span>
          ) : (
            "Ver conta"
          )}
        </OpenRoomButton>
      </div>
    </div>
  );
}
