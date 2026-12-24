import type { ValidationResult } from "@/shared/kernel/result";
import type { LedgerConversation } from "@/conversations/domain/message";
import type { WireIssue } from "../wire";
import { decodeConversationPage } from "./decode";
import type { Path } from "@/lib/wire";
import { decodeSealedChatRow, type SealedChatRow } from "./decode-chat";

export type SealedLedgerConversation = Omit<LedgerConversation, "messages"> & { messages: SealedChatRow[] };

export function decodeSealedLedgerConversation(
  raw: unknown,
  path: Path = [],
): ValidationResult<SealedLedgerConversation, WireIssue> {
  return decodeConversationPage(raw, path, decodeSealedChatRow);
}
