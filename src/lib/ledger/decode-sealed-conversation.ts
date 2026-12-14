import type { ValidationResult } from "@/lib/expense-money";
import type { LedgerConversation, WireIssue } from "@/types/ledger";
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
