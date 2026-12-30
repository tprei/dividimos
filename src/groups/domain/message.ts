import type { Person } from "@/people/domain/person";

export type ChatMessageIdentity = {
  id: string;
  clientId: string;
  groupId: string;
  senderId: string;
  createdAt: string;
  sender: Person | null;
};

export type ChatMessage = ChatMessageIdentity &
  (
    | { erased: false; content: string; evidence?: ChatEvidence }
    | { erased: false; content: null; status: "locked" | "invalid" }
    | { erased: true; content: null }
  );

export type ChatLastMessage = Pick<ChatMessageIdentity, "senderId" | "createdAt" | "sender"> &
  (
    | { erased: false; content: string }
    | { erased: false; content: null; status: "locked" | "invalid" }
    | { erased: true; content: null }
  );

export type ChatEvidence = {
  scope: ChatScope;
  commitment: Uint8Array;
  signature: Uint8Array;
  salt: string;
};

export type ChatScope = {
  groupId: string;
  clientId: string;
  senderId: string;
  senderGeneration: number;
  epoch: number;
};

export function lockedChat(row: ChatMessage | ChatLastMessage | null | undefined): boolean {
  return row !== null && row !== undefined && "status" in row && row.status === "locked";
}
