import { equalBytes } from "@/lib/e2ee/bytes";
import { getAuthGeneration, onAuthGenerationChange, rpcVoid } from "@/lib/sync/client";
import { LedgerError } from "@/lib/sync/errors";
import { loadConversation, refreshGroup } from "@/lib/sync/refresh";
import { useAppStore } from "@/stores/app-store";
import { useKeyStore } from "@/stores/key-store";
import type { ChatMessage } from "@/conversations/domain/message";
import type { Me } from "@/people/domain/person";
import { rollbackAndReconcile } from "./mutation-outcome";
import { prepareSealedChatSend } from "./sealed-chat-send";

export { dispatchNotification, notify, rollbackAndReconcile, type NotifyOutcome, type RollbackStep } from "./mutation-outcome";

type DraftRevocation = "unauthenticated" | "not_a_member" | "stale_account_key";

type ChatDraft = {
  auth: number;
  groupId: string;
  senderId: string;
  /** Undefined until the group is first seen; set once and then never silently changed. */
  acceptedAt: string | null | undefined;
  text: string;
  prepared: ReturnType<typeof prepareSealedChatSend>;
  flight?: Promise<ChatMessage>;
  provisional?: ChatMessage;
  abandoned?: true;
  revoked?: DraftRevocation;
};

// Composer drafts; never persisted. The prepared handle owns the sealed tuple
// and all decisions about resealing.
const drafts = new Map<string, ChatDraft>();

function draftKey(groupId: string, clientId: string): string {
  // Neither UUID can contain a colon.
  return `${groupId}:${clientId}`;
}

function acceptedMembership(state: ReturnType<typeof useAppStore.getState>, groupId: string, senderId: string) {
  return state.groups[groupId]?.members.find(({ userId, status }) => userId === senderId && status === "accepted");
}

function authorityError(draft: ChatDraft, state = useAppStore.getState()): DraftRevocation | undefined {
  if (draft.auth !== getAuthGeneration() || state.me?.id !== draft.senderId) return "unauthenticated";
  if (draft.revoked !== undefined) return draft.revoked;
  if (state.groups[draft.groupId] === undefined) {
    // A group that has not reached the store stays sendable: the server is
    // definitive. Losing a group the draft already knew is a revocation.
    return draft.acceptedAt === undefined ? undefined : "not_a_member";
  }
  const membership = acceptedMembership(state, draft.groupId, draft.senderId);
  if (membership === undefined) return "not_a_member";
  if (draft.acceptedAt === undefined) draft.acceptedAt = membership.acceptedAt;
  return membership.acceptedAt !== draft.acceptedAt ? "not_a_member" : undefined;
}

function assertDraftAuthority(draft: ChatDraft): void {
  const code = authorityError(draft);
  if (code !== undefined) throw new LedgerError(code);
}

function removeProvisional(draft: ChatDraft): void {
  const row = draft.provisional;
  if (row === undefined) return;
  draft.provisional = undefined;
  const state = useAppStore.getState();
  const conversation = state.conversations[draft.groupId];
  if (conversation === undefined) return;
  // The reducer may already have replaced this object with a server row or
  // tombstone for the same clientId. Only remove the object we inserted.
  const index = conversation.messages.indexOf(row);
  if (index === -1) return;
  const messages = conversation.messages.slice();
  messages.splice(index, 1);
  state.patch((s) => ({
    conversations: { ...s.conversations, [draft.groupId]: { ...conversation, messages } },
  }));
}

function releaseDraft(key: string, draft: ChatDraft): void {
  if (drafts.get(key) === draft) drafts.delete(key);
}

function revokeDraft(draft: ChatDraft, code: DraftRevocation): void {
  // Stays registered: the server binds client_id to the first envelope it
  // accepted, so a retry under a new generation must be refused, not resealed.
  draft.revoked ??= code;
  removeProvisional(draft);
}

onAuthGenerationChange(() => {
  for (const draft of drafts.values()) revokeDraft(draft, "unauthenticated");
});

useAppStore.subscribe((state, previous) => {
  const sameViewer = state.me?.id === previous.me?.id;
  if (sameViewer && state.groups === previous.groups) return;
  for (const draft of drafts.values()) {
    if (sameViewer && state.groups[draft.groupId] === previous.groups[draft.groupId]) continue;
    const code = authorityError(draft, state);
    if (code !== undefined) revokeDraft(draft, code);
  }
});

useKeyStore.subscribe((state, previous) => {
  const before = previous.account;
  const after = state.account;
  const switchedViewer = previous.userId !== null && previous.userId !== state.userId;
  const changedAccount = before !== null && before !== after && (after === null || before.userId !== after.userId ||
    before.generation !== after.generation || !equalBytes(before.identityPublicRaw, after.identityPublicRaw));
  if (!switchedViewer && !changedAccount) return;
  for (const draft of drafts.values()) {
    revokeDraft(draft, switchedViewer ? "unauthenticated" : "stale_account_key");
  }
});

/** Retire an edited, discarded or unmounted draft. A dispatched send is not cancellable. */
export function abandonChatDraft(groupId: string, clientId: string): void {
  const key = draftKey(groupId, clientId);
  const draft = drafts.get(key);
  if (draft === undefined) return;
  draft.abandoned = true;
  if (draft.flight === undefined) releaseDraft(key, draft);
  removeProvisional(draft);
}

export function isChatDraftRevoked(groupId: string, clientId: string): boolean {
  return drafts.get(draftKey(groupId, clientId))?.revoked !== undefined;
}

/** Server timestamps use microseconds; keep local sends in the same order. */
let optimisticCounter = 0;

function optimisticCreatedAt(): string {
  optimisticCounter = (optimisticCounter + 1) % 1000;
  const now = new Date();
  const micros = String(optimisticCounter).padStart(3, "0");
  return `${now.toISOString().slice(0, 23)}${micros}Z`;
}

async function runChatDraft(key: string, draft: ChatDraft, me: Me): Promise<ChatMessage> {
  const { groupId, prepared } = draft;
  try {
    try {
      assertDraftAuthority(draft);
      if (draft.abandoned) throw new LedgerError("invalid_argument");
      const clientId = prepared.clientId;
      const provisional: ChatMessage = {
        id: clientId,
        clientId,
        groupId,
        senderId: me.id,
        content: draft.text,
        erased: false,
        createdAt: optimisticCreatedAt(),
        sender: { id: me.id, handle: me.handle, name: me.name, avatarUrl: me.avatarUrl, isBot: me.isBot },
      };
      draft.provisional = provisional;
      useAppStore.getState().applyConversation(groupId, { kind: "broadcast", messages: [provisional], events: [] });
      assertDraftAuthority(draft);
      const ack = await prepared.send();
      assertDraftAuthority(draft);
      // The shared reducer replaces the optimistic row and gives a held
      // tombstone priority over a late live acknowledgement.
      useAppStore.getState().applyConversation(groupId, { kind: "broadcast", messages: [ack], events: [] });
      releaseDraft(key, draft);
      return ack;
    } finally {
      removeProvisional(draft);
    }
  } catch (error) {
    assertDraftAuthority(draft);
    return rollbackAndReconcile([], groupId, error, async (id) => {
      if (drafts.get(key) === draft && !draft.abandoned && authorityError(draft) === undefined) {
        await loadConversation(id);
      }
    }, draft.auth);
  } finally {
    draft.flight = undefined;
    if (draft.abandoned) releaseDraft(key, draft);
  }
}

/**
 * One sealed send per draft. The composer owns the client id: an unchanged
 * retry after an unknown outcome replays the same prepared envelope, and an
 * edited, delivered or scope-lost draft is retired before a new id is minted.
 * A revoked draft refuses its id until the composer retires it.
 * A pending invite already in the store is refused locally; a group that has
 * not reached the store yet (a freshly opened or accepted DM) stays sendable
 * and the server decides.
 */
export async function sendMessage(groupId: string, content: string, clientId: string): Promise<ChatMessage> {
  const state = useAppStore.getState();
  const me = state.me;
  if (me === null) throw new LedgerError("unauthenticated");
  const membership = acceptedMembership(state, groupId, me.id);
  if (membership === undefined && state.groups[groupId] !== undefined) throw new LedgerError("not_a_member");

  const key = draftKey(groupId, clientId);
  let draft = drafts.get(key);
  if (draft === undefined) {
    draft = {
      auth: getAuthGeneration(), groupId, senderId: me.id, acceptedAt: membership?.acceptedAt, text: content,
      prepared: prepareSealedChatSend({ groupId, clientId, text: content }),
    };
    drafts.set(key, draft);
  } else {
    assertDraftAuthority(draft);
    if (draft.abandoned || content !== draft.text) throw new LedgerError("invalid_argument");
  }

  // Install the flight before publishing an optimistic row (store subscribers
  // run synchronously). Duplicate submits join the same operation.
  const active = draft;
  return active.flight ??= Promise.resolve().then(() => runChatDraft(key, active, me));
}

export async function markRead(groupId: string, lastReadMessageId: string): Promise<void> {
  try {
    await rpcVoid("mark_read", {
      p_group_id: groupId,
      p_last_read_message_id: lastReadMessageId,
    });
    await refreshGroup(groupId);
  } catch (error) {
    rollbackAndReconcile([], groupId, error, refreshGroup);
  }
}

export {
  createExpense,
  editExpense,
  deleteExpense,
  restoreExpense,
  expenseGroupId,
} from "./encrypted-expense-mutations";
export { recordSettlement, voidSettlement } from "./encrypted-settlement-mutations";
