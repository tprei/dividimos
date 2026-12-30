import { vi } from "vitest";
import "@/account/application/connect-contexts";
import * as z from "zod/mini";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import type { SealedGroupLedgerMetadata } from "@/groups/infrastructure/group-metadata-wire";
import { encodeMoneyV1 } from "@/ledger/domain/fact-codec";
import { foldGroupLedger, type CachedGroupLedger } from "@/ledger/domain/fold";
import type { ContentV1, DecryptedExpenseVersion, DecryptedFact, MoneyV1 } from "@/ledger/domain/facts";
import { WireString } from "@/shared/kernel/wire";
import { useAppStore } from "@/store/app-store";
import type { OpenedGroupMetadata } from "@/groups/domain/group-snapshot";
import type { GroupMember, MemberStatus } from "@/groups/domain/group";
import type { LedgerExpenseContext } from "@/ledger/domain/expense-record";
import type { Me } from "@/people/domain/person";
import { rpc } from "@/shared/backend/rpc";
import { RequestError } from "@/shared/kernel/request-error";
import { currentEpochKey, requestGroupKeys } from "@/keys/application/load-group-keys";
import { epochKey, knownCurrentEpoch } from "@/keys/application/epoch-keys";
import { FOLD_VERSION, readCachedContents, readCachedLedger } from "@/ledger/infrastructure/ledger-cache";
import type * as LedgerCache from "@/ledger/infrastructure/ledger-cache";
import {
  loadContentVersions,
  resolveAuthorKeys,
  savePrefetchedContents,
  loadLedger,
  loadLedgerFrom,
} from "@/ledger/application/load-ledger";
import { invalidateReadAttempts } from "@/store/read-status";
import { openGroupProfileWire } from "@/groups/application/group-profile";
import type * as SealedGroupProfile from "@/groups/application/group-profile";

const browserSession = vi.hoisted((): { userId: string | null } => ({ userId: null }));
vi.mock("@/shared/backend/rpc", () => ({
  rpc: vi.fn(),
  getSupabase: () => ({
    auth: {
      getSession: async () => ({
        data: { session: browserSession.userId === null ? null : { user: { id: browserSession.userId } } },
      }),
    },
  }),
}));
vi.mock("@/conversations/application/catch-up-chat", () => ({
  catchUpChat: vi.fn(),
}));
vi.mock("@/keys/application/load-group-keys", () => ({
  currentEpochKey: vi.fn(),
  requestGroupKeys: vi.fn(),
}));
vi.mock("@/keys/application/epoch-keys", () => ({
  epochKey: vi.fn(),
  knownCurrentEpoch: vi.fn(),
}));
vi.mock("@/keys/application/unlock-account", () => ({
  sessionUserId: vi.fn(),
  settleAccountKeys: vi.fn(async () => {}),
}));
vi.mock("@/ledger/application/load-ledger", () => ({
  loadContentVersions: vi.fn(),
  loadExpenseHistory: vi.fn(),
  resolveAuthorKeys: vi.fn(),
  savePrefetchedContents: vi.fn(),
  loadLedgerFrom: vi.fn(),
  loadLedger: vi.fn(),
}));
vi.mock("@/ledger/infrastructure/ledger-cache", async (importOriginal) => ({
  ...(await importOriginal<typeof LedgerCache>()),
  readCachedContents: vi.fn(),
  deleteCachedLedger: vi.fn(),
  readCachedLedger: vi.fn(),
}));
vi.mock("@/rooms/application/open-room-summary", () => ({ openListedRoomSummary: vi.fn() }));
vi.mock("@/groups/application/group-profile", async (importOriginal) => ({
  ...(await importOriginal<typeof SealedGroupProfile>()),
  openGroupProfileWire: vi.fn(),
}));

export function setBrowserSessionUser(userId: string | null): void {
  browserSession.userId = userId;
}

export const AT = "2026-11-02T10:00:00.000Z";
export const ME_ID = "00000000-0000-4000-8000-000000000001";
export const PEER = "00000000-0000-4000-8000-000000000002";
export const groupId = (n: number): string => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const EXPENSE = "30000000-0000-4000-8000-000000000001";
export const GUEST_EXPENSE = "30000000-0000-4000-8000-000000000003";
export const GUEST = "40000000-0000-4000-8000-000000000001";
export const GROUP = groupId(1);

export const me: Me = {
  id: ME_ID,
  handle: "ana",
  name: "Ana",
  avatarUrl: null,
  isBot: false,
  email: "ana@example.com",
  onboarded: true,
  notificationPreferences: {},
};

function member(userId: string, status: MemberStatus, id: string): GroupMember {
  return {
    groupId: id,
    userId,
    status,
    invitedBy: null,
    acceptedAt: status === "accepted" ? AT : null,
    user: { id: userId, handle: userId.slice(-4), name: userId.slice(-4), avatarUrl: null, isBot: false },
  };
}

export function metadata(
  id: string,
  input: { status?: MemberStatus; lastActivityAt?: string } = {},
): OpenedGroupMetadata {
  return {
    group: {
      id,
      kind: "group",
      name: "Viagem",
      creatorId: PEER,
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 5,
      createdAt: AT,
    },
    dmCounterparty: null,
    dmState: "normal",
    members: [member(ME_ID, input.status ?? "accepted", id), member(PEER, "accepted", id)],
    lastEventId: 3,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: input.lastActivityAt ?? AT,
    archivedAt: null,
    financialHistorySharedAt: null,
    formerMembers: [],
    overview: { avatar: { kind: "initials" } },
  };
}

/** The sealed shape `get_group_ledger_metadata` returns: name and avatar live inside `profile`. */
export function sealedMetadata(
  id: string,
  input: { status?: MemberStatus; lastActivityAt?: string } = {},
): SealedGroupLedgerMetadata {
  return {
    group: { id, kind: "group", creatorId: PEER, dmUserA: null, dmUserB: null, ledgerVersion: 5, createdAt: AT },
    dmCounterparty: null,
    dmState: "normal",
    members: [member(ME_ID, input.status ?? "accepted", id), member(PEER, "accepted", id)],
    lastEventId: 3,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: input.lastActivityAt ?? AT,
    archivedAt: null,
    financialHistorySharedAt: null,
    formerMembers: [],
    profile: { epoch: 1, revision: 1, ct: "\\x0102" },
  };
}

export function expenseVersion(input: {
  groupId: string;
  expenseId: string;
  seq: number;
  versionNo: number;
  totalCents: number;
  createdAt?: string;
}): DecryptedExpenseVersion {
  const half = input.totalCents / 2;
  const money: MoneyV1 = {
    v: 1,
    expenseType: "single_amount",
    totalCents: input.totalCents,
    participants: [
      { kind: "user", userId: ME_ID },
      { kind: "user", userId: PEER },
    ],
    shares: [half, half],
    payers: [{ participantIndex: 0, amountCents: input.totalCents }],
    assignmentRoomId: null,
  };
  return {
    kind: "expense_version",
    seq: input.seq,
    groupId: input.groupId,
    expenseId: input.expenseId,
    versionNo: input.versionNo,
    authorId: ME_ID,
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: 1,
    lifecycle: "active",
    participantUserIds: [ME_ID, PEER].sort(),
    guestIds: [],
    money,
    moneyJson: encodeMoneyV1(money),
    signatureValid: true,
    createdAt: input.createdAt ?? AT,
  };
}

export function ledgerOf(
  id: string,
  blockedAtSeq: number | null = null,
  extraFacts: DecryptedFact[] = [],
): CachedGroupLedger {
  const facts: DecryptedFact[] = [
    { kind: "membership", seq: 1, groupId: id, userId: ME_ID, change: "accepted", createdAt: AT },
    { kind: "membership", seq: 2, groupId: id, userId: PEER, change: "accepted", createdAt: AT },
    expenseVersion({ groupId: id, expenseId: EXPENSE, seq: 3, versionNo: 1, totalCents: 1000 }),
    ...extraFacts,
  ];
  const state = foldGroupLedger(id, facts);
  return { foldVersion: FOLD_VERSION, groupId: id, lastSeq: state.lastSeq, state, blockedAtSeq };
}

export function content(title: string): ContentV1 {
  return {
    v: 1,
    title,
    merchantName: null,
    occurredOn: "2026-11-01",
    serviceFeeBasisPoints: 0,
    fixedFeeCents: 0,
    items: [],
    itemAssignments: null,
    splitMethod: "equal",
  };
}

export function paymentFact(): Extract<DecryptedFact, { kind: "settlement" }> {
  return {
    kind: "settlement",
    seq: 4,
    groupId: GROUP,
    settlementId: "payment",
    operationId: "operation",
    fromKind: "user",
    fromId: PEER,
    toUserId: ME_ID,
    authorId: ME_ID,
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: 1,
    allowOverpay: false,
    money: { v: 1, amountCents: 300, allowOverpay: false },
    signatureValid: true,
    createdAt: AT,
  };
}

export async function ledgerRpc(name: unknown, args: unknown): Promise<unknown> {
  if (name === "get_ledger_expense_context") {
    return { groupId: GROUP, assignmentRoom: null, claimLinks: [] } satisfies LedgerExpenseContext;
  }
  const asked = z.object({ p_known: z.array(z.object({ groupId: WireString })) }).safeParse(args);
  if (asked.success) {
    return {
      groups: asked.data.p_known.map(({ groupId: id }) => ({
        groupId: id,
        digest: id.replaceAll("-", ""),
        currentEpoch: 1,
        change: { metadata: sealedMetadata(id), ledger: { facts: [], ledgerVersion: 5, hasMore: false }, contents: [] },
      })),
    };
  }
  const parsed = z.object({ p_group_id: WireString }).safeParse(args);
  if (!parsed.success) throw new RequestError("invalid_argument");
  return sealedMetadata(parsed.data.p_group_id);
}

export async function resetLedgerRefreshTest(): Promise<void> {
  vi.clearAllMocks();
  invalidateReadAttempts();
  useAppStore.getState().reset();
  useAppStore.setState({ me });
  const key = await importAeadKey(new Uint8Array(32));
  vi.mocked(currentEpochKey).mockResolvedValue({ epoch: 1, key });
  vi.mocked(epochKey).mockResolvedValue(null);
  vi.mocked(knownCurrentEpoch).mockReturnValue(1);
  vi.mocked(requestGroupKeys).mockResolvedValue();
  vi.mocked(openGroupProfileWire).mockResolvedValue({ v: 1, name: "Viagem", avatar: { kind: "initials" } });
  vi.mocked(readCachedContents).mockResolvedValue(new Map());
  vi.mocked(readCachedLedger).mockResolvedValue(null);
  vi.mocked(loadContentVersions).mockResolvedValue([
    { groupId: GROUP, expenseId: EXPENSE, versionNo: 1, content: content("Almoço") },
  ]);
  vi.mocked(loadLedger).mockImplementation(async (id: string) => ledgerOf(id));
  vi.mocked(loadLedgerFrom).mockImplementation(async (id: string) => ledgerOf(id));
  vi.mocked(resolveAuthorKeys).mockResolvedValue(new Map());
  vi.mocked(savePrefetchedContents).mockResolvedValue();
  vi.mocked(rpc).mockImplementation(ledgerRpc);
}
