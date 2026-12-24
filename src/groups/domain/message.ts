import type { ChatEvidence } from "@/groups/infrastructure/message-wire";
import type { UserProfile } from "@/people/domain/person";

export type ChatMessageIdentity = {
  id: string;
  clientId: string;
  groupId: string;
  senderId: string;
  createdAt: string;
  sender: UserProfile | null;
};

export type ChatMessage = ChatMessageIdentity & (
  | { erased: false; content: string; evidence?: ChatEvidence }
  | { erased: false; content: null; status: "locked" | "invalid" }
  | { erased: true; content: null }
);

export type ChatLastMessage = Pick<ChatMessageIdentity, "senderId" | "createdAt" | "sender"> & (
  | { erased: false; content: string }
  | { erased: false; content: null; status: "locked" | "invalid" }
  | { erased: true; content: null }
);
