"use client";

import { useMemo } from "react";
import type { EventCopyContext } from "@/conversations/domain/event-copy";
import { facesOf } from "@/conversations/domain/event-faces";
import type { GroupEvent } from "@/conversations/domain/message";
import type { ReportMessageEvidence } from "@/conversations/domain/report";
import { onlyArrivals, type TimelineBlock, type TimelineEntry, timelineBlocks } from "@/conversations/domain/timeline";
import { ReportContentAction } from "@/conversations/ui/report/report-content-action";
import { ChatMessageBubble } from "@/conversations/ui/thread/chat-message-bubble";
import { ChatThreadSkeleton } from "@/conversations/ui/thread/chat-thread-skeleton";
import { EventCard, SettledCard } from "@/conversations/ui/thread/event-card";
import { RoomOpenedEvent } from "@/conversations/ui/thread/room-opened-event";
import { TimelineMark, TimelineRow } from "@/conversations/ui/thread/timeline-row";
import { useChatThreadScroll } from "@/conversations/ui/thread/use-chat-thread-scroll";
import type { GroupPerson } from "@/groups/domain/event-names";
import type { ChatMessage } from "@/groups/domain/message";
import type { Settlement } from "@/ledger/domain/settlement-record";
import { firstNameOf, sentenceStart } from "@/people/domain/display-name";
import type { OpenableGroupRoom } from "@/rooms/ui/list/use-open-group-room";
import { clockTime } from "@/shared/kernel/dates";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/ui/cn";
import { EmptyState } from "@/shared/ui/empty-state";

function reportEvidenceOf(message: ChatMessage): ReportMessageEvidence | null {
  if (message.content === null || message.evidence == null) return null;
  return { text: message.content, salt: message.evidence.salt };
}

export interface ChatThreadProps {
  groupId: string;
  meId: string;
  messages: ChatMessage[];
  events: GroupEvent[];
  settlements: Settlement[];
  /** The name to use mid-sentence. Null for someone the group never listed. */
  nameOf: (id: string) => string | null;
  /** The face of anyone the group ever listed, guests included. */
  personOf: (id: string) => GroupPerson | null;
  /** Between two people: nobody needs a name over their messages, and the words say "conversa". */
  isDm?: boolean;
  loading?: boolean;
  hasMore?: boolean;
  /** Server-confirmed contiguous boundary this thread may acknowledge. */
  acknowledgeThroughId?: string | null;
  /** Fires once that boundary is actually present in the rendered timeline. */
  onRenderedThrough?: (messageId: string) => void;
  onLoadMore?: () => void;
  pendingRoomId?: string | null;
  onOpenRoom?: (room: OpenableGroupRoom) => void;
  /** Makes other people's faces open their profile. */
  onOpenPerson?: (userId: string) => void;
  /** The group's keyring is locked here, so the thread offers no money actions. */
  moneyHidden?: boolean;
}

interface EntryView {
  groupId: string;
  copy: EventCopyContext;
  personOf: (id: string) => GroupPerson | null;
  voidedIds: ReadonlySet<string>;
  pendingRoomId: string | null;
  onOpenRoom?: (room: OpenableGroupRoom) => void;
  onOpenPerson?: (userId: string) => void;
}

function MessageEntry({
  entry,
  blockTime,
  view,
}: {
  entry: Extract<TimelineEntry, { kind: "message" }>;
  blockTime: string;
  view: EntryView;
}) {
  const { message, startsRun } = entry;
  const { copy, personOf, onOpenPerson } = view;
  const own = message.senderId === copy.viewerId;
  const sender = personOf(message.senderId) ?? (message.sender && { ...message.sender, isGuest: false });
  const name = copy.nameOf(message.senderId) ?? (message.sender && firstNameOf(message.sender.name));
  return (
    <TimelineRow
      people={startsRun && sender ? [sender] : []}
      viewerId={copy.viewerId}
      align="start"
      onOpenPerson={onOpenPerson}
    >
      <div className="flex min-w-0 items-start gap-1">
        <div className="min-w-0 flex-1">
          <ChatMessageBubble
            message={message}
            isOwn={own}
            senderLabel={!own && !copy.isDm && startsRun && name ? sentenceStart(name) : undefined}
            timeShown={clockTime(message.createdAt) === clockTime(blockTime)}
          />
        </div>
        {!own && message.sender !== null && (
          <ReportContentAction
            key={`${copy.viewerId}:${message.id}`}
            subject={message.sender}
            messageId={message.id}
            evidence={reportEvidenceOf(message)}
          />
        )}
      </div>
    </TimelineRow>
  );
}

function EventEntry({ entry, view }: { entry: Extract<TimelineEntry, { kind: "event" }>; view: EntryView }) {
  const [event] = entry.events;
  const { copy, onOpenPerson, onOpenRoom } = view;
  const people = facesOf(entry.events, view.personOf);
  if (event.kind === "assignment_room_opened") {
    if (!onOpenRoom) return null;
    return (
      <RoomOpenedEvent
        event={event}
        meId={copy.viewerId}
        actorName={sentenceStart(
          (event.actorId && copy.nameOf(event.actorId)) || firstNameOf(event.actor?.name ?? "") || "alguém",
        )}
        people={people}
        pendingRoomId={view.pendingRoomId}
        onOpenRoom={onOpenRoom}
        onOpenPerson={onOpenPerson}
      />
    );
  }
  const voided = event.settlementId !== null && view.voidedIds.has(event.settlementId);
  return (
    <>
      <TimelineRow people={people} viewerId={copy.viewerId} onOpenPerson={onOpenPerson}>
        <EventCard events={entry.events} groupId={view.groupId} copy={copy} personOf={view.personOf} voided={voided} />
      </TimelineRow>
      {event.clears === "group" && !voided && !copy.isDm && (
        <TimelineRow people={[]} viewerId={copy.viewerId}>
          <SettledCard />
        </TimelineRow>
      )}
    </>
  );
}

function Block({ block, view }: { block: TimelineBlock; view: EntryView }) {
  return (
    <section className="relative before:absolute before:inset-y-0 before:left-5 before:w-px before:-translate-x-1/2 before:bg-border first:before:top-6 last:before:bottom-4">
      <TimelineMark at={block.at} startsDay={block.startsDay} />
      <div className="flex flex-col gap-2">
        {block.entries.map((entry) =>
          entry.kind === "message" ? (
            <MessageEntry key={entry.key} entry={entry} blockTime={block.at} view={view} />
          ) : (
            <EventEntry key={entry.key} entry={entry} view={view} />
          ),
        )}
      </div>
    </section>
  );
}

export function ChatThread({
  groupId,
  meId,
  messages,
  events,
  settlements,
  nameOf,
  personOf,
  isDm = false,
  loading,
  hasMore,
  acknowledgeThroughId,
  onRenderedThrough,
  onLoadMore,
  pendingRoomId = null,
  onOpenRoom,
  onOpenPerson,
  moneyHidden = false,
}: ChatThreadProps) {
  const { scrollRef, bottomRef, handleScroll } = useChatThreadScroll({
    itemCount: messages.length + events.length,
    messages,
    acknowledgeThroughId,
    onRenderedThrough,
  });
  const blocks = useMemo(() => timelineBlocks(messages, events), [messages, events]);
  const voidedIds = useMemo(
    () =>
      new Set([
        ...settlements.flatMap(({ id, status }) => (status === "voided" ? [id] : [])),
        ...events.flatMap(({ kind, settlementId }) =>
          kind === "settlement_voided" && settlementId !== null ? [settlementId] : [],
        ),
      ]),
    [settlements, events],
  );

  const nothingYet = (
    <EmptyState
      miniature="papo"
      title="Nenhuma mensagem"
      description={
        moneyHidden
          ? "Envie uma mensagem para começar a conversa."
          : "Envie uma mensagem ou registre um pagamento para começar a conversa."
      }
    />
  );

  if (blocks.length === 0) return loading ? <ChatThreadSkeleton /> : nothingYet;

  const view: EntryView = {
    groupId,
    copy: { viewerId: meId, nameOf, isDm },
    personOf,
    voidedIds,
    pendingRoomId,
    onOpenRoom,
    onOpenPerson,
  };
  const quiet = !loading && !hasMore && messages.length === 0 && onlyArrivals(events);

  return (
    <div
      ref={scrollRef}
      onScroll={handleScroll}
      aria-busy={loading}
      data-testid="chat-thread"
      className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-4 pb-4"
    >
      {quiet && <div className="flex flex-1 flex-col justify-center">{nothingYet}</div>}
      <div className={cn(!quiet && "mt-auto")}>
        {hasMore && onLoadMore && (
          <div className="flex justify-center pt-3">
            <Button variant="outline" size="sm" onClick={onLoadMore} pending={loading} data-testid="chat-load-more">
              Carregar anteriores
            </Button>
          </div>
        )}
        {blocks.map((block) => (
          <Block key={block.key} block={block} view={view} />
        ))}
      </div>
      <div ref={bottomRef} />
    </div>
  );
}
