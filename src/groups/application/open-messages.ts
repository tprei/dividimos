import { CryptoError } from "@/shared/kernel/crypto-error";
import {
  openSealedChatRow,
  type OpenedChatMessage,
  type SealedChatLive,
  type SealedChatRow,
} from "@/groups/infrastructure/message-wire";
import type { SealedGroupLedgerMetadata, SealedLedgerBootstrap } from "@/groups/infrastructure/group-metadata-wire";
import { useAppStore } from "@/store/app-store";
import type { GroupLedgerMetadata, GroupSnapshot, LedgerBootstrap } from "@/groups/domain/group";
import type { Person } from "@/people/domain/person";
import { requestGroupKeys } from "@/keys/application/load-group-keys";
import { epochKey } from "@/keys/application/epoch-keys";
import type { AuthorKeyRef } from "@/ledger/infrastructure/open-fact";
import { resolveAuthorKeys } from "@/ledger/application/load-ledger";
import { currentSession } from "@/shared/backend/session";
import { isAcceptedMember } from "@/groups/domain/membership";

export type ChatViewRow =
  | OpenedChatMessage
  | (Pick<SealedChatLive, "id" | "clientId" | "groupId" | "senderId" | "createdAt" | "sender"> & {
      erased: false;
      content: null;
      evidence: null;
      status: "locked" | "invalid";
    });

export type ChatViewMetadata = Omit<GroupLedgerMetadata, "lastMessage"> & { lastMessage: ChatViewRow | null };

type EpochRef = Pick<SealedChatLive, "groupId" | "epoch">;
type AccessRef = Pick<SealedChatLive, "groupId" | "senderId">;

function epochRefKey({ groupId, epoch }: EpochRef): string {
  return `${groupId}:${epoch}`;
}

function authorRefKey({ senderId, senderGeneration }: SealedChatLive): string {
  return `${senderId}:${senderGeneration}`;
}

function unavailableRow(row: SealedChatLive, status: "locked" | "invalid"): ChatViewRow {
  const { id, clientId, groupId, senderId, createdAt, sender } = row;
  return { id, clientId, groupId, senderId, createdAt, sender, erased: false, content: null, evidence: null, status };
}

function accepted(snapshot: GroupSnapshot, viewerId: string): boolean {
  return isAcceptedMember(snapshot.members, viewerId);
}

function watchChatAccess(rows: readonly AccessRef[]) {
  const senders = new Set(rows.map(({ senderId }) => senderId));
  const groups = new Set(rows.map(({ groupId }) => groupId));
  const blocked = new Set<string>();
  const lost = new Set<string>();
  const session = currentSession();
  const initial = useAppStore.getState();

  function rememberBlocked(users: readonly Person[]): void {
    for (const { id } of users) if (senders.has(id)) blocked.add(id);
  }

  rememberBlocked(initial.blockedUsers);
  const stop =
    rows.length === 0
      ? () => undefined
      : useAppStore.subscribe((state, previous) => {
          if (state.blockedUsers !== previous.blockedUsers) rememberBlocked(state.blockedUsers);
          if (state.groups === previous.groups) return;
          for (const groupId of groups) {
            const before = previous.groups[groupId];
            if (before === undefined) continue;
            const after = state.groups[groupId];
            const viewerId = previous.me?.id;
            if (
              after === undefined ||
              (viewerId !== undefined &&
                before.members !== after.members &&
                accepted(before, viewerId) &&
                !accepted(after, viewerId))
            )
              lost.add(groupId);
          }
        });

  return {
    stop,
    assertAuth() {
      session.assertCurrent();
    },
    canOpen({ groupId, senderId }: AccessRef) {
      return !lost.has(groupId) && !blocked.has(senderId);
    },
  };
}

function uniqueEpochs(rows: readonly SealedChatLive[]): Map<string, EpochRef> {
  const refs = new Map<string, EpochRef>();
  for (const row of rows) refs.set(epochRefKey(row), row);
  return refs;
}

function loadEpochs(refs: ReadonlyMap<string, EpochRef>): Promise<[string, CryptoKey | null][]> {
  return Promise.all(
    Array.from(refs, async ([id, { groupId, epoch }]): Promise<[string, CryptoKey | null]> => [
      id,
      await epochKey(groupId, epoch),
    ]),
  );
}

async function openChatBatch<T>(
  rows: readonly SealedChatRow[],
  present: (opened: ChatViewRow[], canOpen: (row: AccessRef) => boolean) => T,
): Promise<T> {
  const live = rows.filter((row): row is SealedChatLive => !row.erased);
  const access = watchChatAccess(rows);
  try {
    const eligible = live.filter(access.canOpen);
    const authors = new Map<string, AuthorKeyRef>();
    for (const row of eligible) {
      const id = authorRefKey(row);
      if (!authors.has(id)) authors.set(id, { authorId: row.senderId, authorGeneration: row.senderGeneration });
    }
    const keys = new Map<string, CryptoKey | null>();
    let authorKeys: ReadonlyMap<string, Uint8Array> = new Map();
    if (eligible.length > 0) {
      const [resolvedAuthors, resolvedEpochs] = await Promise.all([
        resolveAuthorKeys([...authors.values()]),
        loadEpochs(uniqueEpochs(eligible)),
      ]);
      access.assertAuth();
      authorKeys = resolvedAuthors;
      for (const [id, key] of resolvedEpochs) keys.set(id, key);

      const needsEpoch = (row: SealedChatLive) => access.canOpen(row) && keys.get(epochRefKey(row)) === null;
      if (eligible.some(needsEpoch)) {
        await requestGroupKeys();
        access.assertAuth();
        const missing = uniqueEpochs(eligible.filter(needsEpoch));
        if (missing.size > 0) {
          const retried = await loadEpochs(missing);
          access.assertAuth();
          for (const [id, key] of retried) keys.set(id, key);
        }
      }
    }

    const opened = await Promise.all(
      rows.map(async (row): Promise<ChatViewRow> => {
        if (row.erased) return openSealedChatRow(row);
        if (!access.canOpen(row)) return unavailableRow(row, "locked");
        const key = keys.get(epochRefKey(row));
        const authorKey = authorKeys.get(authorRefKey(row));
        if (!key || !authorKey) return unavailableRow(row, "locked");
        try {
          return await openSealedChatRow(row, key, authorKey);
        } catch (error) {
          if (error instanceof CryptoError) return unavailableRow(row, "invalid");
          throw error;
        }
      }),
    );
    access.assertAuth();
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      if (!row.erased && !access.canOpen(row)) opened[i] = unavailableRow(row, "locked");
    }
    return present(opened, access.canOpen);
  } finally {
    access.stop();
    access.assertAuth();
  }
}

export function openChatRows(rows: readonly SealedChatRow[]): Promise<ChatViewRow[]> {
  return openChatBatch(rows, (opened) => opened);
}

export function openChatMetadata(wire: SealedGroupLedgerMetadata): Promise<ChatViewMetadata> {
  const { lastMessage, ...meta } = wire;
  if (lastMessage === null) return Promise.resolve({ ...meta, lastMessage: null });
  return openChatBatch([lastMessage], ([opened]) => ({ ...meta, lastMessage: opened }));
}

export function openChatBootstrap(
  wire: SealedLedgerBootstrap,
): Promise<Omit<LedgerBootstrap, "groups"> & { groups: ChatViewMetadata[] }> {
  const { groups: wires, ...root } = wire;
  const rows: SealedChatRow[] = [];
  const seen = new Set<string>();
  for (const { lastMessage } of wires) {
    if (lastMessage === null || seen.has(lastMessage.id)) continue;
    seen.add(lastMessage.id);
    rows.push(lastMessage);
  }
  if (rows.length === 0) {
    return Promise.resolve({
      ...root,
      groups: wires.map((meta): ChatViewMetadata => ({ ...meta, lastMessage: null })),
    });
  }
  return openChatBatch(rows, (opened, canOpen) => {
    const byId = new Map<string, ChatViewRow>();
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      if (canOpen(row)) byId.set(row.id, opened[i]);
    }
    return {
      ...root,
      groups: wires.map(({ lastMessage, ...meta }): ChatViewMetadata => ({
        ...meta,
        lastMessage: lastMessage === null ? null : (byId.get(lastMessage.id) ?? null),
      })),
    };
  });
}
