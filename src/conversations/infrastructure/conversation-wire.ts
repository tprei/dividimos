import type { ValidationResult } from "@/shared/kernel/result";
import type { ConversationReadWatermark, LedgerConversation } from "@/conversations/domain/message";
import { decodeWire, ok, type Path, WireBool, WireId, type WireIssue } from "@/shared/kernel/wire";
import { decodeSealedChatRow, type SealedChatRow } from "@/groups/infrastructure/message-wire";
import { LedgerEventSchema } from "@/conversations/infrastructure/event-wire";
import type { PageCursor } from "@/shared/kernel/page";
import { CanonicalTimestamp } from "@/shared/kernel/timestamps";
import * as z from "zod/mini";

export type SealedLedgerConversation = Omit<LedgerConversation, "messages"> & { messages: SealedChatRow[] };

export function decodeSealedLedgerConversation(
  raw: unknown,
  path: Path = [],
): ValidationResult<SealedLedgerConversation, WireIssue> {
  return decodeConversationPage(raw, path, decodeSealedChatRow);
}

const MessageCursorSchema = z.nullable(
  z.strictObject({
    createdAt: CanonicalTimestamp,
    id: WireId,
  }),
) satisfies z.ZodMiniType<PageCursor | null>;

/** Event ids are PostgreSQL bigints; JSON delivers them as numbers. */
const EventCursorSchema = z.nullable(
  z.strictObject({
    createdAt: CanonicalTimestamp,
    id: z.pipe(
      z.int().check(z.gte(1)),
      z.transform((eventId) => String(eventId)),
    ),
  }),
) satisfies z.ZodMiniType<PageCursor | null>;

const ReadWatermarkSchema = z.nullable(
  z.strictObject({
    lastReadAt: CanonicalTimestamp,
    lastReadMessageId: WireId,
  }),
) satisfies z.ZodMiniType<ConversationReadWatermark | null>;

const ConversationPageSchema = z.strictObject({
  messages: z.custom<unknown[]>((value) => Array.isArray(value)),
  messageCursor: MessageCursorSchema,
  messagesComplete: WireBool,
  events: z.array(LedgerEventSchema),
  eventCursor: EventCursorSchema,
  eventsComplete: WireBool,
  readWatermark: ReadWatermarkSchema,
});

export function decodeConversationPage<M>(
  raw: unknown,
  path: Path,
  decodeMessage: (message: unknown, messagePath: Path) => ValidationResult<M, WireIssue>,
): ValidationResult<Omit<LedgerConversation, "messages"> & { messages: M[] }, WireIssue> {
  const page = decodeWire(ConversationPageSchema, raw, path);
  if (!page.ok) return page;

  const messages: M[] = [];
  for (const [index, message] of page.value.messages.entries()) {
    const decoded = decodeMessage(message, [...path, "messages", index]);
    if (!decoded.ok) return decoded;
    messages.push(decoded.value);
  }

  return ok({ ...page.value, messages });
}
