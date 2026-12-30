import { type DecodeFn, EMPTY_GROUP_STATE, resetKeysTest, useLocalAccount } from "@/test/keys-test-support";
import "@/account/application/connect-contexts";
import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { loadLockedGroups } from "@/conversations/application/load-locked-groups";
import type { SealedGroupLedgerMetadata } from "@/groups/infrastructure/group-metadata-wire";
import { epochKey } from "@/keys/application/epoch-keys";
import { useKeyStore } from "@/keys/application/keys-store";
import { requestGroupKeys } from "@/keys/application/load-group-keys";
import { startWithoutBackup, unlockAccountKeys } from "@/keys/application/unlock-account";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import type { DirectoryKeyRow } from "@/keys/infrastructure/key-directory-wire";
import { hpkeSeal } from "@/keys/infrastructure/key-wrapping";
import { KEYRING_WRAP_INFO, keyringWrapAad } from "@/keys/infrastructure/labels";
import { wipeLedgerCache } from "@/ledger/infrastructure/ledger-cache";
import type { Me } from "@/people/domain/person";
import { invalidateSyncReads, loadMyOpenRooms } from "@/rooms/application/load-rooms";
import { sealRoomGroupKey } from "@/rooms/infrastructure/room-key";
import { sealCreateRoomDraft } from "@/rooms/infrastructure/room-write-args";
import { rpc } from "@/shared/backend/rpc";
import { fromPgBytea, toPgBytea, utf8 } from "@/shared/kernel/bytes";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { DEVICE_ID, G1, type Generated, keyRow, makeKeys, ME, OTHER, signedProofRow } from "@/test/keys-test-fixtures";
import { GroupDetailContent } from "./group-detail-content";

vi.mock("next/navigation", () => ({
  usePathname: () => `/app/groups/${G1}`,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const SITIO = G1;
const DIRCEU = OTHER;
const TRUTA = "15598609-3155-4986-8931-559860931559";
const MERCADINHO = "15598609-3155-4986-8931-559860931560";
const AT = "2026-12-26T21:40:00.000Z";
const PROTECTED = "Divisão protegida neste aparelho";
const EPOCH_KEYS = [utf8("sitio-em-cunha-epoch-one-1559860"), utf8("sitio-em-cunha-epoch-two-9315598")];

const elza: Me = {
  id: ME,
  handle: "elza",
  name: "Elza Moura",
  avatarUrl: null,
  isBot: false,
  email: "elza@example.com",
  onboarded: true,
  notificationPreferences: {},
};
const dirceu = { id: DIRCEU, handle: "dirceu", name: "Dirceu Paiva", avatarUrl: null, isBot: false };

let server: {
  epoch: number;
  dirceuKeys: Generated;
  directory: DirectoryKeyRow[];
  elzaPhone: { generation: number; encryptionKey: Uint8Array };
  released: { groupId: string; epoch: number; sealed: string }[];
  rooms: { summary: Record<string, unknown>; key: Record<string, unknown>; keyHeld?: Promise<void> }[];
};

async function dirceuReleasesKey(epoch: number): Promise<void> {
  const { generation, encryptionKey } = server.elzaPhone;
  const sealed = await hpkeSeal({
    recipientPublicRaw: encryptionKey,
    info: utf8(KEYRING_WRAP_INFO),
    aad: keyringWrapAad(SITIO, epoch, ME, generation),
    plaintext: EPOCH_KEYS[epoch - 1],
  });
  server.released.push({ groupId: SITIO, epoch, sealed: toPgBytea(sealed) });
}

async function dirceuOpensRoom(id: string, title: string, keyHeld?: Promise<void>): Promise<void> {
  const roomKey = new Uint8Array(32).fill(93);
  const draft = await sealCreateRoomDraft(
    {
      groupTarget: { kind: "existing", groupId: SITIO },
      header: { title, occurredOn: "2026-12-26", serviceFeeBasisPoints: 1_000, fixedFeeCents: 0, discountCents: 0 },
      items: [
        {
          description: "Truta na brasa",
          quantityMilliunits: 1_000,
          unitPriceCents: 9_304,
          totalPriceCents: 9_304,
          splitMode: "shared",
        },
        {
          description: "Pinhão",
          quantityMilliunits: 1_000,
          unitPriceCents: 4_876,
          totalPriceCents: 4_876,
          splitMode: "shared",
        },
      ],
      participants: [{ id: "15598609-3155-4986-8931-5598609315a1", displayName: dirceu.name, userId: DIRCEU }],
    },
    id,
    roomKey,
  );
  const { epoch } = server;
  const ct = await sealRoomGroupKey({
    roomId: id,
    groupId: SITIO,
    epoch,
    roomKey,
    epochKey: await importAeadKey(EPOCH_KEYS[epoch - 1]),
  });
  server.rooms.push({
    keyHeld,
    key: { kind: "group", groupId: SITIO, epoch, ct: toPgBytea(ct) },
    summary: {
      id,
      groupId: SITIO,
      status: "open",
      revision: 1,
      headerCt: toPgBytea(draft.headerCt),
      summaryCt: toPgBytea(draft.summaryCt),
      itemCount: 2,
      ownedItemCount: 0,
      claimers: [],
      host: dirceu,
      createdAt: AT,
      expenseId: null,
      joined: false,
    },
  });
}

function metadata(): SealedGroupLedgerMetadata {
  return {
    group: {
      id: SITIO,
      kind: "group",
      creatorId: DIRCEU,
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 2,
      createdAt: AT,
    },
    dmCounterparty: null,
    dmState: "normal",
    members: [elza, dirceu].map(({ id, handle, name, avatarUrl, isBot }) => ({
      groupId: SITIO,
      userId: id,
      status: "accepted",
      invitedBy: null,
      acceptedAt: AT,
      user: { id, handle, name, avatarUrl, isBot },
    })),
    lastEventId: 2,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: AT,
    archivedAt: null,
    financialHistorySharedAt: null,
    formerMembers: [],
    profile: null,
  };
}

function proofs() {
  return Promise.all(
    EPOCH_KEYS.slice(0, server.epoch).map((raw, index) =>
      signedProofRow(server.dirceuKeys, { groupId: SITIO, epoch: index + 1, creatorId: DIRCEU, raw }),
    ),
  );
}

type Args = {
  p_user_ids: string[];
  p_after_seq: number;
  p_encryption_public_key: string;
  p_room_id: string;
  p_known: { groupId: string; afterSeq: number }[];
};

async function answer(name: string, args: Args): Promise<unknown> {
  switch (name) {
    case "get_account_keys":
      return server.directory.filter(({ userId }) => args.p_user_ids.includes(userId));
    case "register_account_keys":
      server.elzaPhone = { generation: 2, encryptionKey: fromPgBytea(args.p_encryption_public_key) };
      return { generation: 2, deviceId: DEVICE_ID };
    case "get_my_keyring_state":
      return {
        groups: [{ groupId: SITIO, currentEpoch: server.epoch, rotationRequiredAt: null }],
        wraps: server.released,
        pending: [],
        epochs: await proofs(),
      };
    case "get_group_keyring_state":
      return { ...EMPTY_GROUP_STATE, currentEpoch: server.epoch, epochs: await proofs() };
    case "get_ledger_portfolio_since":
      return {
        groups: await Promise.all(
          args.p_known.map(async ({ groupId, afterSeq }) => ({
            groupId,
            digest: "0".repeat(32),
            currentEpoch: server.epoch,
            metadata: metadata(),
            contents: [],
            ledger: await answer("get_ledger_since", { ...args, p_after_seq: afterSeq }),
          })),
        ),
      };
    case "get_group_ledger_metadata":
      return metadata();
    case "get_ledger_since": {
      const facts = [ME, DIRCEU].map((userId, index) => ({
        kind: "membership",
        seq: index + 1,
        groupId: SITIO,
        userId,
        change: "accepted",
        createdAt: AT,
      }));
      return { facts: facts.slice(args.p_after_seq), ledgerVersion: 2, hasMore: false };
    }
    case "list_open_assignment_rooms":
    case "list_my_open_assignment_rooms":
      return { rooms: server.rooms.map(({ summary }) => summary) };
    case "get_assignment_room_key": {
      const room = server.rooms.find(({ summary }) => summary.id === args.p_room_id);
      await room?.keyHeld;
      return room?.key;
    }
    case "list_account_key_backups":
      return [];
    default:
      throw new RequestError("unknown", { message: `unexpected rpc: ${name}` });
  }
}

function showGroupBeforeItsKey(): void {
  const { group, ...meta } = metadata();
  useAppStore.setState({ me: elza, hydrated: true });
  useAppStore.getState().applyLedgerMetadata([
    {
      ...meta,
      lastMessage: null,
      group: { ...group, name: "Sítio em Cunha" },
      overview: { avatar: { kind: "initials" } },
    },
  ]);
}

beforeEach(async () => {
  await resetKeysTest();
  await wipeLedgerCache();
  invalidateSyncReads();
  useAppStore.getState().reset();
  const dirceuKeys = await makeKeys();
  server = {
    epoch: 1,
    dirceuKeys,
    directory: [keyRow({ userId: DIRCEU, generation: 1, keys: dirceuKeys })],
    elzaPhone: { generation: 1, encryptionKey: new Uint8Array(32) },
    released: [],
    rooms: [],
  };
  vi.mocked(rpc).mockImplementation(async (name: string, args: unknown, decode: DecodeFn) => {
    const decoded = decode(await answer(name, args as Args));
    if (!decoded.ok) throw new RequestError("invalid_wire", { cause: decoded.issue });
    return decoded.value;
  });
});

function timesAsked(name: string): number {
  return vi.mocked(rpc).mock.calls.filter(([asked]) => asked === name).length;
}

/** Elza bought a new phone and tapped "Continuar sem backup". */
async function startOnTheNewPhone(): Promise<void> {
  server.directory.push(keyRow({ userId: ME, generation: 1, keys: await makeKeys() }));
  await dirceuOpensRoom(TRUTA, "Truta do Sítio");
  showGroupBeforeItsKey();
  await unlockAccountKeys(ME);
  await startWithoutBackup();
}

async function expectRoomToMark(): Promise<void> {
  expect(await screen.findByRole("button", { name: /Marcar meus itens/ }, { timeout: 5_000 })).toBeEnabled();
  expect(screen.getByText("Truta do Sítio")).toBeInTheDocument();
  expect(screen.queryByText(PROTECTED)).not.toBeInTheDocument();
}

it("lets someone mark their items once a friend releases the group key to their new phone", async () => {
  await startOnTheNewPhone();
  render(<GroupDetailContent groupId={SITIO} />);
  expect(await screen.findByRole("heading", { name: "Acesso pendente" })).toBeInTheDocument();
  await waitFor(() =>
    expect(useAppStore.getState().openAssignmentRoomsByGroupId[SITIO]).toMatchObject([{ id: TRUTA, locked: true }]),
  );

  await dirceuReleasesKey(1);
  await act(() => loadLockedGroups());

  await expectRoomToMark();
});

it("opens every room when the key arrives after one was read and before the other", async () => {
  await startOnTheNewPhone();
  const slowRead = Promise.withResolvers<void>();
  await dirceuOpensRoom(MERCADINHO, "Mercadinho do Sítio", slowRead.promise);
  render(<GroupDetailContent groupId={SITIO} />);
  await waitFor(() => expect(timesAsked("get_assignment_room_key")).toBe(2));
  expect(await epochKey(SITIO, 1)).toBeNull();

  await dirceuReleasesKey(1);
  await act(() => loadLockedGroups());
  await act(async () => slowRead.resolve());

  await waitFor(() => expect(screen.getAllByRole("button", { name: /Marcar meus itens/ })).toHaveLength(2), {
    timeout: 5_000,
  });
  expect(screen.queryByText(PROTECTED)).not.toBeInTheDocument();
});

it("reads the rooms once while nobody releases the key", async () => {
  await startOnTheNewPhone();
  const syncs = timesAsked("get_my_keyring_state");

  await loadMyOpenRooms();
  await requestGroupKeys();

  expect(useAppStore.getState().openAssignmentRoomsByGroupId[SITIO]).toMatchObject([{ id: TRUTA, locked: true }]);
  expect(timesAsked("list_my_open_assignment_rooms")).toBe(1);
  expect(timesAsked("list_open_assignment_rooms")).toBe(0);
  expect(timesAsked("get_my_keyring_state") - syncs).toBeLessThanOrEqual(2);
});

it("lets a friend mark their items in a room opened after the host disconnected a device while they were offline", async () => {
  const mine = await useLocalAccount();
  useKeyStore.getState().setUserId(ME);
  useKeyStore.getState().setStatus("ready");
  server.directory.push(keyRow({ userId: ME, generation: 1, keys: mine }));
  server.elzaPhone = { generation: 1, encryptionKey: mine.encryption.publicRaw };
  await dirceuReleasesKey(1);
  showGroupBeforeItsKey();
  await loadLockedGroups();
  render(<GroupDetailContent groupId={SITIO} />);
  expect(await screen.findByRole("radiogroup", { name: "Seções do grupo" })).toBeInTheDocument();

  server.epoch = 2;
  await dirceuReleasesKey(2);
  await dirceuOpensRoom(TRUTA, "Truta do Sítio");
  await act(() => loadMyOpenRooms());

  await expectRoomToMark();
});
