import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateSymmetricKeyBytes, importAeadKey } from "@/keys/infrastructure/encryption";
import { toPgBytea } from "@/shared/kernel/bytes";
import { sealChat } from "@/groups/infrastructure/message-format";
import { generateIdentityKeyPair, importSigningKey } from "@/keys/infrastructure/signing";
import type { SealedChatLive, SealedChatTombstone } from "@/groups/infrastructure/message-wire";
import type { SealedGroupLedgerMetadata, SealedLedgerBootstrap } from "@/groups/infrastructure/group-metadata-wire";
import { useAppStore } from "@/store/app-store";
import type { OpenedGroupMetadata } from "@/groups/domain/group-snapshot";
import type { Me, Person } from "@/people/domain/person";
import { RequestError } from "@/shared/kernel/request-error";
import { requestGroupKeys } from "@/keys/application/load-group-keys";
import { epochKey } from "@/keys/application/epoch-keys";
import { resolveAuthorKeys } from "@/ledger/application/load-ledger";
import { openChatBootstrap, openChatMetadata, openChatRows } from "./open-messages";
import { startNewSession } from "@/shared/backend/session";

vi.mock("@/keys/application/load-group-keys", () => ({
  requestGroupKeys: vi.fn(),
}));
vi.mock("@/keys/application/epoch-keys", () => ({
  epochKey: vi.fn(),
}));
vi.mock("@/ledger/application/load-ledger", () => ({ resolveAuthorKeys: vi.fn() }));

const uuid = (id: number) => `00000000-0000-4000-8000-${String(id).padStart(12, "0")}`;
const GROUP = uuid(1);
const GROUP_B = uuid(101);
const GROUP_C = uuid(102);
const GROUP_D = uuid(103);
const AT = "2026-11-02T10:00:00.123456Z";
const ALICE: Person = { id: uuid(2), handle: "alice", name: "Alice", avatarUrl: null, isBot: false };
const BOB: Person = { id: uuid(3), handle: "bob", name: "Bob", avatarUrl: null, isBot: false };
const ME: Me = {
  id: uuid(4),
  handle: "ana",
  name: "Ana",
  avatarUrl: null,
  isBot: false,
  email: "ana@example.com",
  onboarded: true,
  notificationPreferences: {},
};

function metadata(lastMessage: SealedGroupLedgerMetadata["lastMessage"], groupId = GROUP): SealedGroupLedgerMetadata {
  return {
    group: {
      id: groupId,
      kind: "group",
      creatorId: ME.id,
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 5,
      createdAt: AT,
    },
    dmCounterparty: null,
    dmState: "normal",
    members: [ME, ALICE, BOB].map((user) => ({
      groupId,
      userId: user.id,
      status: "accepted",
      invitedBy: null,
      acceptedAt: AT,
      user,
    })),
    lastEventId: 7,
    unreadCount: 3,
    lastMessage,
    lastActivityAt: AT,
    archivedAt: null,
    financialHistorySharedAt: null,
    formerMembers: [],
    profile: { epoch: 1, revision: 1, ct: "\\x0102" },
  };
}

function openedMetadata(): OpenedGroupMetadata {
  return {
    group: {
      id: GROUP,
      kind: "group",
      name: "Viagem",
      creatorId: ME.id,
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 5,
      createdAt: AT,
    },
    dmCounterparty: null,
    dmState: "normal",
    members: [ME, ALICE, BOB].map((user) => ({
      groupId: GROUP,
      userId: user.id,
      status: "accepted",
      invitedBy: null,
      acceptedAt: AT,
      user,
    })),
    lastEventId: 7,
    unreadCount: 3,
    lastMessage: null,
    lastActivityAt: AT,
    archivedAt: null,
    financialHistorySharedAt: null,
    formerMembers: [],
    overview: { avatar: { kind: "initials" } },
  };
}

function bootstrapWire(groups: SealedGroupLedgerMetadata[]): SealedLedgerBootstrap {
  return { me: ME, groups, serverTime: "2026-11-02T10:00:01.000000Z" };
}

function tombstoneRow(id: number, groupId: string, senderId: string): SealedChatTombstone {
  return {
    id: uuid(id),
    clientId: uuid(id + 100),
    groupId,
    senderId,
    createdAt: AT,
    sender: null,
    erased: true,
    epoch: null,
    senderGeneration: null,
    ct: null,
    commitment: null,
    signature: null,
  };
}

async function identity() {
  const pair = await generateIdentityKeyPair();
  return { signingKey: await importSigningKey(pair.privatePkcs8), publicRaw: pair.publicRaw };
}

async function sealed(input: {
  id: number;
  key: CryptoKey;
  signingKey: CryptoKey;
  text: string;
  epoch?: number;
  generation?: number;
  sender?: Person;
  groupId?: string;
}): Promise<SealedChatLive> {
  const { id, key, signingKey, text, epoch = 1, generation = 1, sender = ALICE, groupId = GROUP } = input;
  const envelope = await sealChat({
    scope: { groupId, clientId: uuid(id + 100), senderId: sender.id, senderGeneration: generation, epoch },
    key,
    signingKey,
    text,
  });
  return {
    id: uuid(id),
    clientId: envelope.clientId,
    groupId,
    senderId: sender.id,
    createdAt: AT,
    sender,
    erased: false,
    epoch,
    senderGeneration: generation,
    ct: toPgBytea(envelope.ct),
    commitment: toPgBytea(envelope.commitment),
    signature: toPgBytea(envelope.signature),
  };
}

function base(row: SealedChatLive | SealedChatTombstone) {
  const { id, clientId, groupId, senderId, createdAt, sender } = row;
  return { id, clientId, groupId, senderId, createdAt, sender };
}

function unavailable(row: SealedChatLive, status: "locked" | "invalid" = "locked") {
  return { ...base(row), erased: false, content: null, evidence: null, status };
}

async function liveFixture() {
  const key = await importAeadKey(generateSymmetricKeyBytes());
  const alice = await identity();
  const row = await sealed({ id: 10, key, signingKey: alice.signingKey, text: "Oi" });
  vi.mocked(resolveAuthorKeys).mockResolvedValue(new Map([[`${ALICE.id}:1`, alice.publicRaw]]));
  vi.mocked(epochKey).mockResolvedValue(key);
  return { row, key, alice };
}

beforeEach(() => {
  vi.resetAllMocks();
  useAppStore.getState().reset();
  useAppStore.setState({ me: ME });
  useAppStore.getState().applyLedgerMetadata([openedMetadata()]);
  vi.mocked(resolveAuthorKeys).mockResolvedValue(new Map());
  vi.mocked(epochKey).mockResolvedValue(null);
  vi.mocked(requestGroupKeys).mockResolvedValue();
});

afterEach(() => vi.restoreAllMocks());

describe("open sealed chat", () => {
  it("keeps locked row positions and opens each historical epoch when keys arrive", async () => {
    const alice = await identity();
    const newerAlice = await identity();
    const oldKey = await importAeadKey(generateSymmetricKeyBytes());
    const newKey = await importAeadKey(generateSymmetricKeyBytes());
    const [old, alsoOld, recent] = await Promise.all([
      sealed({ id: 10, key: oldKey, signingKey: alice.signingKey, text: "primeira" }),
      sealed({ id: 11, key: oldKey, signingKey: alice.signingKey, text: "segunda" }),
      sealed({ id: 12, key: newKey, signingKey: newerAlice.signingKey, text: "terceira", epoch: 2, generation: 2 }),
    ]);
    const authorKeys = new Map([
      [`${ALICE.id}:1`, alice.publicRaw],
      [`${ALICE.id}:2`, newerAlice.publicRaw],
    ]);
    vi.mocked(resolveAuthorKeys).mockResolvedValue(authorKeys);
    vi.mocked(epochKey).mockImplementation(async (_groupId, epoch) => (epoch === 2 ? newKey : null));

    await expect(openChatRows([recent, alsoOld, old])).resolves.toEqual([
      expect.objectContaining({ ...base(recent), erased: false, content: "terceira" }),
      unavailable(alsoOld),
      unavailable(old),
    ]);
    expect(resolveAuthorKeys).toHaveBeenCalledExactlyOnceWith([
      { authorId: ALICE.id, authorGeneration: 2 },
      { authorId: ALICE.id, authorGeneration: 1 },
    ]);
    expect(vi.mocked(epochKey).mock.calls).toEqual([
      [GROUP, 2],
      [GROUP, 1],
      [GROUP, 1],
    ]);
    expect(requestGroupKeys).toHaveBeenCalledOnce();

    const oldKeyArrived = Promise.withResolvers<void>();
    const refreshing = Promise.withResolvers<void>();
    vi.mocked(requestGroupKeys).mockImplementationOnce(() => {
      refreshing.resolve();
      return oldKeyArrived.promise;
    });
    const reopened = openChatRows([recent, alsoOld, old]);
    await refreshing.promise;
    vi.mocked(epochKey).mockImplementation(async (_groupId, epoch) => (epoch === 2 ? newKey : oldKey));
    oldKeyArrived.resolve();
    await expect(reopened).resolves.toEqual([
      expect.objectContaining({
        ...base(recent),
        content: "terceira",
        evidence: expect.objectContaining({ scope: expect.objectContaining({ epoch: 2, senderGeneration: 2 }) }),
      }),
      expect.objectContaining({
        ...base(alsoOld),
        content: "segunda",
        evidence: expect.objectContaining({ scope: expect.objectContaining({ epoch: 1, senderGeneration: 1 }) }),
      }),
      expect.objectContaining({ ...base(old), content: "primeira" }),
    ]);
    expect(vi.mocked(epochKey).mock.calls.slice(3)).toEqual([
      [GROUP, 2],
      [GROUP, 1],
      [GROUP, 1],
    ]);
    expect(requestGroupKeys).toHaveBeenCalledTimes(2);
  });

  it("opens a tombstone without looking up key material or attaching a status", async () => {
    const tombstone: SealedChatTombstone = {
      id: uuid(10),
      clientId: uuid(110),
      groupId: GROUP,
      senderId: ALICE.id,
      createdAt: AT,
      sender: null,
      erased: true,
      epoch: null,
      senderGeneration: null,
      ct: null,
      commitment: null,
      signature: null,
    };
    const erased = { ...base(tombstone), erased: true, content: null, evidence: null };
    const wire = metadata(tombstone);
    await expect(openChatRows([tombstone])).resolves.toEqual([erased]);
    await expect(openChatMetadata(wire)).resolves.toEqual({ ...wire, lastMessage: erased });
    expect(resolveAuthorKeys).not.toHaveBeenCalled();
    expect(epochKey).not.toHaveBeenCalled();
    expect(requestGroupKeys).not.toHaveBeenCalled();
  });

  it("preserves unread and the preview cursor when content cannot be opened", async () => {
    const { row } = await liveFixture();
    const wire = metadata(row);
    vi.mocked(resolveAuthorKeys).mockResolvedValue(new Map());
    await expect(openChatMetadata(wire)).resolves.toEqual({ ...wire, lastMessage: unavailable(row) });
    expect(requestGroupKeys).not.toHaveBeenCalled();
    const empty = metadata(null);
    await expect(openChatMetadata(empty)).resolves.toEqual(empty);
  });

  it("distinguishes unsuccessful verification and decryption from unavailable keys", async () => {
    const { row, key, alice } = await liveFixture();
    const badSignature = { ...row, signature: toPgBytea(new Uint8Array(64)) };
    const wrongKey = await importAeadKey(generateSymmetricKeyBytes());
    const badCiphertext = await sealed({ id: 11, key: wrongKey, signingKey: alice.signingKey, text: "segredo" });
    const missingAuthor = await sealed({ id: 12, key, signingKey: alice.signingKey, text: "outra", generation: 2 });
    await expect(openChatRows([badSignature, badCiphertext, missingAuthor, row])).resolves.toEqual([
      unavailable(badSignature, "invalid"),
      unavailable(badCiphertext, "invalid"),
      unavailable(missingAuthor),
      expect.objectContaining({ ...base(row), content: "Oi", evidence: expect.any(Object) }),
    ]);
    expect(requestGroupKeys).not.toHaveBeenCalled();

    const failure = new RequestError("invalid_wire");
    vi.mocked(resolveAuthorKeys).mockRejectedValueOnce(failure);
    await expect(openChatRows([row])).rejects.toBe(failure);
  });

  it("does not ask for blocked authors or their otherwise unused epoch keys", async () => {
    const { row, key, alice } = await liveFixture();
    const bob = await identity();
    const visible = await sealed({ id: 11, key, signingKey: bob.signingKey, text: "visível", sender: BOB, epoch: 2 });
    vi.mocked(resolveAuthorKeys).mockResolvedValue(
      new Map([
        [`${ALICE.id}:1`, alice.publicRaw],
        [`${BOB.id}:1`, bob.publicRaw],
      ]),
    );
    useAppStore.getState().applyUserBlocks([ALICE]);
    await expect(openChatRows([row, visible])).resolves.toEqual([
      unavailable(row),
      expect.objectContaining({ ...base(visible), content: "visível" }),
    ]);
    expect(resolveAuthorKeys).toHaveBeenCalledExactlyOnceWith([{ authorId: BOB.id, authorGeneration: 1 }]);
    expect(epochKey).toHaveBeenCalledExactlyOnceWith(GROUP, 2);
    expect(requestGroupKeys).not.toHaveBeenCalled();
  });

  it("does not retry or reopen a row blocked and cleared while the keyring is held", async () => {
    const { row, key } = await liveFixture();
    vi.mocked(epochKey).mockResolvedValue(null);
    const refresh = Promise.withResolvers<void>();
    const requested = Promise.withResolvers<void>();
    vi.mocked(requestGroupKeys).mockImplementationOnce(() => {
      requested.resolve();
      return refresh.promise;
    });
    const opening = openChatRows([row]);
    await requested.promise;
    useAppStore.getState().applyUserBlocks([ALICE]);
    useAppStore.getState().applyUserBlocks([]);
    vi.mocked(epochKey).mockResolvedValue(key);
    refresh.resolve();
    await expect(opening).resolves.toEqual([unavailable(row)]);
    expect(epochKey).toHaveBeenCalledOnce();
  });

  it("discards plaintext and evidence when a block arrives during real decryption", async () => {
    const { row } = await liveFixture();
    const decrypting = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const decrypt = globalThis.crypto.subtle.decrypt.bind(globalThis.crypto.subtle);
    vi.spyOn(globalThis.crypto.subtle, "decrypt").mockImplementationOnce(async (...args) => {
      const plaintext = await decrypt(...args);
      decrypting.resolve();
      await release.promise;
      return plaintext;
    });
    const wire = metadata(row);
    const opening = openChatMetadata(wire);
    await decrypting.promise;
    useAppStore.getState().applyUserBlocks([ALICE]);
    release.resolve();
    await expect(opening).resolves.toEqual({ ...wire, lastMessage: unavailable(row) });
  });

  it("does not reopen a group removed and reinserted while author keys were held", async () => {
    const { row, alice } = await liveFixture();
    const directory = Promise.withResolvers<Map<string, Uint8Array>>();
    vi.mocked(resolveAuthorKeys).mockReturnValueOnce(directory.promise);
    const opening = openChatRows([row]);
    useAppStore.getState().removeGroup(GROUP);
    useAppStore.getState().applyLedgerMetadata([openedMetadata()]);
    directory.resolve(new Map([[`${ALICE.id}:1`, alice.publicRaw]]));
    await expect(opening).resolves.toEqual([unavailable(row)]);
    expect(requestGroupKeys).not.toHaveBeenCalled();
  });

  it("rejects an old auth generation before starting a keyring request", async () => {
    const { row } = await liveFixture();
    const pending = Promise.withResolvers<CryptoKey | null>();
    vi.mocked(epochKey).mockReturnValueOnce(pending.promise);
    const opening = openChatRows([row]);
    startNewSession();
    pending.resolve(null);
    await expect(opening).rejects.toMatchObject({ code: "unauthenticated" });
    expect(requestGroupKeys).not.toHaveBeenCalled();
  });

  it("opens each distinct preview in one batch and preserves group order", async () => {
    const alice = await identity();
    const newerAlice = await identity();
    const bob = await identity();
    const key = await importAeadKey(generateSymmetricKeyBytes());
    vi.mocked(resolveAuthorKeys).mockResolvedValue(
      new Map([
        [`${ALICE.id}:1`, alice.publicRaw],
        [`${ALICE.id}:2`, newerAlice.publicRaw],
        [`${BOB.id}:1`, bob.publicRaw],
      ]),
    );
    vi.mocked(epochKey).mockResolvedValue(key);
    const [first, second, third] = await Promise.all([
      sealed({ id: 10, key, signingKey: alice.signingKey, text: "primeira" }),
      sealed({ id: 11, key, signingKey: bob.signingKey, text: "segunda", sender: BOB, groupId: GROUP_B }),
      sealed({
        id: 12,
        key,
        signingKey: newerAlice.signingKey,
        text: "terceira",
        generation: 2,
        epoch: 2,
        groupId: GROUP_C,
      }),
    ]);
    const wire = bootstrapWire([metadata(third, GROUP_C), metadata(second, GROUP_B), metadata(first)]);
    await expect(openChatBootstrap(wire)).resolves.toEqual({
      me: ME,
      serverTime: wire.serverTime,
      groups: [
        { ...metadata(null, GROUP_C), lastMessage: expect.objectContaining({ ...base(third), content: "terceira" }) },
        { ...metadata(null, GROUP_B), lastMessage: expect.objectContaining({ ...base(second), content: "segunda" }) },
        { ...metadata(null), lastMessage: expect.objectContaining({ ...base(first), content: "primeira" }) },
      ],
    });
    expect(resolveAuthorKeys).toHaveBeenCalledExactlyOnceWith([
      { authorId: ALICE.id, authorGeneration: 2 },
      { authorId: BOB.id, authorGeneration: 1 },
      { authorId: ALICE.id, authorGeneration: 1 },
    ]);
    expect(vi.mocked(epochKey).mock.calls).toEqual([
      [GROUP_C, 2],
      [GROUP_B, 1],
      [GROUP, 1],
    ]);
    expect(requestGroupKeys).not.toHaveBeenCalled();
  });

  it("opens a repeated preview row once and resolves every slot by id", async () => {
    const { row } = await liveFixture();
    const group = metadata(row);
    const wire = bootstrapWire([group, { ...group }]);
    await expect(openChatBootstrap(wire)).resolves.toEqual({
      me: ME,
      serverTime: wire.serverTime,
      groups: [
        { ...metadata(null), lastMessage: expect.objectContaining({ ...base(row), content: "Oi" }) },
        { ...metadata(null), lastMessage: expect.objectContaining({ ...base(row), content: "Oi" }) },
      ],
    });
    expect(resolveAuthorKeys).toHaveBeenCalledExactlyOnceWith([{ authorId: ALICE.id, authorGeneration: 1 }]);
    expect(epochKey).toHaveBeenCalledExactlyOnceWith(GROUP, 1);
  });

  it("resolves previews by read privilege: denied drops, missing keys lock, absent stays null", async () => {
    const { row, key, alice } = await liveFixture();
    const bob = await identity();
    const denied = await sealed({
      id: 11,
      key,
      signingKey: bob.signingKey,
      text: "segredo",
      sender: BOB,
      groupId: GROUP_B,
    });
    const locked = await sealed({
      id: 12,
      key,
      signingKey: alice.signingKey,
      text: "guardada",
      groupId: GROUP_C,
      epoch: 9,
    });
    vi.mocked(epochKey).mockImplementation(async (_groupId, epoch) => (epoch === 9 ? null : key));
    useAppStore.getState().applyUserBlocks([BOB]);
    const wire = bootstrapWire([
      metadata(row),
      metadata(denied, GROUP_B),
      metadata(locked, GROUP_C),
      metadata(null, GROUP_D),
    ]);
    await expect(openChatBootstrap(wire)).resolves.toEqual({
      me: ME,
      serverTime: wire.serverTime,
      groups: [
        { ...metadata(null), lastMessage: expect.objectContaining({ ...base(row), content: "Oi" }) },
        { ...metadata(null, GROUP_B), lastMessage: null },
        { ...metadata(null, GROUP_C), lastMessage: unavailable(locked) },
        { ...metadata(null, GROUP_D), lastMessage: null },
      ],
    });
    expect(resolveAuthorKeys).toHaveBeenCalledExactlyOnceWith([{ authorId: ALICE.id, authorGeneration: 1 }]);
    expect(requestGroupKeys).toHaveBeenCalledOnce();
  });

  it("keeps a visible tombstone preview and drops a blocked one", async () => {
    const visible = tombstoneRow(10, GROUP, ALICE.id);
    const denied = tombstoneRow(11, GROUP_B, BOB.id);
    useAppStore.getState().applyUserBlocks([BOB]);
    const wire = bootstrapWire([metadata(visible), metadata(denied, GROUP_B)]);
    await expect(openChatBootstrap(wire)).resolves.toEqual({
      me: ME,
      serverTime: wire.serverTime,
      groups: [
        { ...metadata(null), lastMessage: { ...base(visible), erased: true, content: null, evidence: null } },
        { ...metadata(null, GROUP_B), lastMessage: null },
      ],
    });
    expect(resolveAuthorKeys).not.toHaveBeenCalled();
    expect(epochKey).not.toHaveBeenCalled();
    expect(requestGroupKeys).not.toHaveBeenCalled();
  });

  it("drops a preview blocked while author keys are in flight", async () => {
    const { row, alice } = await liveFixture();
    const directory = Promise.withResolvers<Map<string, Uint8Array>>();
    vi.mocked(resolveAuthorKeys).mockReturnValueOnce(directory.promise);
    const wire = bootstrapWire([metadata(row)]);
    const opening = openChatBootstrap(wire);
    useAppStore.getState().applyUserBlocks([ALICE]);
    directory.resolve(new Map([[`${ALICE.id}:1`, alice.publicRaw]]));
    await expect(opening).resolves.toEqual({ me: ME, serverTime: wire.serverTime, groups: [metadata(null)] });
    expect(requestGroupKeys).not.toHaveBeenCalled();
  });

  it("drops a preview of a group lost while author keys are in flight", async () => {
    const { row, alice } = await liveFixture();
    const directory = Promise.withResolvers<Map<string, Uint8Array>>();
    vi.mocked(resolveAuthorKeys).mockReturnValueOnce(directory.promise);
    const wire = bootstrapWire([metadata(row)]);
    const opening = openChatBootstrap(wire);
    useAppStore.getState().removeGroup(GROUP);
    useAppStore.getState().applyLedgerMetadata([openedMetadata()]);
    directory.resolve(new Map([[`${ALICE.id}:1`, alice.publicRaw]]));
    await expect(opening).resolves.toEqual({ me: ME, serverTime: wire.serverTime, groups: [metadata(null)] });
    expect(requestGroupKeys).not.toHaveBeenCalled();
  });

  it("coalesces one keyring request for every missing preview epoch", async () => {
    const alice = await identity();
    const key = await importAeadKey(generateSymmetricKeyBytes());
    const [first, second] = await Promise.all([
      sealed({ id: 10, key, signingKey: alice.signingKey, text: "um" }),
      sealed({ id: 11, key, signingKey: alice.signingKey, text: "dois", groupId: GROUP_B, epoch: 2 }),
    ]);
    vi.mocked(resolveAuthorKeys).mockResolvedValue(new Map([[`${ALICE.id}:1`, alice.publicRaw]]));
    vi.mocked(epochKey).mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValue(key);
    const wire = bootstrapWire([metadata(first), metadata(second, GROUP_B)]);
    await expect(openChatBootstrap(wire)).resolves.toEqual({
      me: ME,
      serverTime: wire.serverTime,
      groups: [
        { ...metadata(null), lastMessage: expect.objectContaining({ ...base(first), content: "um" }) },
        { ...metadata(null, GROUP_B), lastMessage: expect.objectContaining({ ...base(second), content: "dois" }) },
      ],
    });
    expect(requestGroupKeys).toHaveBeenCalledOnce();
    expect(vi.mocked(epochKey).mock.calls).toEqual([
      [GROUP, 1],
      [GROUP_B, 2],
      [GROUP, 1],
      [GROUP_B, 2],
    ]);
  });

  it("rejects a bootstrap when the auth generation advances mid-flight", async () => {
    const { row } = await liveFixture();
    const pending = Promise.withResolvers<CryptoKey | null>();
    vi.mocked(epochKey).mockReturnValueOnce(pending.promise);
    const opening = openChatBootstrap(bootstrapWire([metadata(row)]));
    startNewSession();
    pending.resolve(null);
    await expect(opening).rejects.toMatchObject({ code: "unauthenticated" });
    expect(requestGroupKeys).not.toHaveBeenCalled();
  });

  it("returns absent previews without key material lookups", async () => {
    const wire = bootstrapWire([metadata(null), metadata(null, GROUP_B)]);
    await expect(openChatBootstrap(wire)).resolves.toEqual({
      me: ME,
      serverTime: wire.serverTime,
      groups: [metadata(null), metadata(null, GROUP_B)],
    });
    expect(resolveAuthorKeys).not.toHaveBeenCalled();
    expect(epochKey).not.toHaveBeenCalled();
    expect(requestGroupKeys).not.toHaveBeenCalled();
  });
});
