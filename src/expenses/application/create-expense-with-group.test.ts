import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SealedGroupLedgerMetadata } from "@/groups/infrastructure/group-metadata-wire";
import { useAppStore } from "@/store/app-store";
import type { ExpenseHeader, ExpensePayload } from "@/ledger/domain/expense-record";
import type { Me } from "@/people/domain/person";
import { rpc } from "@/shared/backend/rpc";
import { createExpense } from "./save-expense";
import { RequestError } from "@/shared/kernel/request-error";
import { newGroupKeyring } from "@/keys/application/rotate-group-key";
import { loadGroupKeys } from "@/keys/application/load-group-keys";
import { notify } from "@/notifications/application/announce-event";
import { createExpenseWithGroup, type FirstExpenseDraft } from "./create-expense-with-group";

vi.mock("@/shared/backend/rpc", () => ({
  rpc: vi.fn(),
}));
vi.mock("./save-expense", () => ({ createExpense: vi.fn() }));
vi.mock("@/keys/application/rotate-group-key", () => ({ newGroupKeyring: vi.fn() }));
vi.mock("@/keys/application/load-group-keys", () => ({
  loadGroupKeys: vi.fn(),
}));
vi.mock("@/notifications/application/announce-event", () => ({ notify: vi.fn() }));
const profiles = vi.hoisted(() => new WeakMap<object, { v: 1; name: string; avatar: { kind: "initials" } }>());
vi.mock("@/groups/application/group-profile", () => ({
  openGroupProfileWire: vi.fn(async (_groupId: string, wire: object) => profiles.get(wire)),
  sealCreationProfile: vi.fn(async () => new Uint8Array([1])),
}));

const ANA = "00000000-0000-4000-8000-000000000001";
const BRUNO = "00000000-0000-4000-8000-000000000002";
const CARLA = "00000000-0000-4000-8000-000000000003";
const AT = "2026-11-26T10:00:00.000Z";

const draft: FirstExpenseDraft = {
  groupId: "20000000-0000-4000-8000-000000000001",
  clientId: "30000000-0000-4000-8000-000000000001",
  ownerId: ANA,
  groupName: "Viagem",
  memberIds: [BRUNO],
};

const header: ExpenseHeader = {
  occurredOn: "2026-11-26",
  title: "Almoço",
  merchantName: null,
  expenseType: "single_amount",
  totalCents: 1000,
  serviceFeeBasisPoints: 0,
  fixedFeeCents: 0,
  discountCents: 0,
};

const payload: ExpensePayload = {
  items: [],
  participants: [
    { kind: "user", userId: ANA },
    { kind: "user", userId: BRUNO },
  ],
  shares: [500, 500],
  payers: [{ participantIndex: 0, amountCents: 1000 }],
  itemAssignments: null,
};

const me: Me = {
  id: ANA,
  handle: "ana",
  name: "Ana",
  avatarUrl: null,
  isBot: false,
  email: "ana@example.com",
  onboarded: true,
  notificationPreferences: {},
};

const commit = vi.fn(async () => undefined);
const ack = { groupId: draft.groupId, ledgerVersion: 4, eventId: 12, expenseId: draft.clientId, versionNo: 1 };

function createdGroup(input: { name?: string; invited?: string[] } = {}): Record<string, unknown> {
  const profile = { epoch: 1, revision: 1, ct: "\\x01" };
  profiles.set(profile, { v: 1, name: input.name ?? "Viagem", avatar: { kind: "initials" } });
  const facts = [ANA, ...(input.invited ?? [BRUNO])].map((userId, index) => ({
    kind: "membership",
    seq: index + 1,
    groupId: draft.groupId,
    userId,
    change: index === 0 ? "accepted" : "invited",
    createdAt: AT,
  }));
  const metadata: SealedGroupLedgerMetadata = {
    group: {
      id: draft.groupId,
      kind: "group",
      creatorId: ANA,
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 9,
      createdAt: AT,
    },
    dmCounterparty: null,
    dmState: "normal",
    members: [],
    lastEventId: 0,
    unreadCount: 0,
    lastMessage: {
      id: "40000000-0000-4000-8000-000000000001",
      clientId: "50000000-0000-4000-8000-000000000001",
      groupId: draft.groupId,
      senderId: ANA,
      sender: null,
      createdAt: AT,
      erased: false,
      epoch: 1,
      senderGeneration: 1,
      ct: `\\x${"00".repeat(62)}`,
      commitment: `\\x${"00".repeat(32)}`,
      signature: `\\x${"00".repeat(64)}`,
    },
    lastActivityAt: AT,
    archivedAt: null,
    financialHistorySharedAt: null,
    formerMembers: [],
    profile,
  };
  return {
    get_group_ledger_metadata: metadata,
    get_ledger_since: {
      facts: [
        ...facts,
        {
          kind: "membership",
          seq: 9,
          groupId: draft.groupId,
          userId: CARLA,
          change: "invited",
          createdAt: "2026-11-27",
        },
      ],
      ledgerVersion: 9,
      hasMore: false,
    },
    get_group_keyring_state: {
      currentEpoch: 1,
      rotationRequiredAt: null,
      members: [],
      pending: [],
      myWraps: [],
      epochs: [{ groupId: draft.groupId, epoch: 1, creatorId: ANA }],
    },
  };
}

function respond(answers: Record<string, unknown>): void {
  vi.mocked(rpc).mockImplementation(async (name: string) => {
    const answer = answers[name];
    if (answer instanceof Error) throw answer;
    if (answer === undefined) throw new Error(`unexpected rpc ${name}`);
    return answer;
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  useAppStore.getState().reset();
  useAppStore.setState({ me });
  vi.mocked(newGroupKeyring).mockResolvedValue({
    groupId: draft.groupId,
    wraps: [],
    commit,
    encryptionKey: vi.fn(),
    sealKeyring: vi.fn(),
    proof: {
      groupId: draft.groupId,
      epoch: 1,
      creatorId: ANA,
      creatorGeneration: 1,
      commitment: new Uint8Array(32),
      signature: new Uint8Array(64),
    },
  });
  vi.mocked(createExpense).mockResolvedValue(ack);
});

describe("createExpenseWithGroup", () => {
  it("refuses a draft it could not save before any group exists", async () => {
    const outsider: ExpensePayload = {
      ...payload,
      participants: [
        { kind: "user", userId: ANA },
        { kind: "user", userId: CARLA },
      ],
    };
    const refusals: Array<[{ draft: FirstExpenseDraft; header: ExpenseHeader; payload: ExpensePayload }, string]> = [
      [{ draft: { ...draft, ownerId: BRUNO }, header, payload }, "invalid_argument"],
      [{ draft, header: { ...header, receiptAccessKey: "1234" }, payload }, "invalid_argument"],
      [{ draft, header, payload: { ...payload, shares: [500, 400] } }, "invalid_payload"],
      [{ draft, header, payload: outsider }, "participant_not_member"],
      [
        {
          draft: { ...draft, ownerId: ANA, memberIds: [BRUNO, CARLA] },
          header,
          payload: {
            ...payload,
            participants: [
              { kind: "user", userId: BRUNO },
              { kind: "user", userId: CARLA },
            ],
          },
        },
        "creator_not_participant",
      ],
    ];
    for (const [input, code] of refusals) {
      await expect(createExpenseWithGroup(input)).rejects.toMatchObject({ code });
    }
    expect(newGroupKeyring).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("creates the group with its proven epoch before saving the expense under the draft ids", async () => {
    respond({ create_group: { groupId: draft.groupId, ledgerVersion: 2, eventId: 11 } });

    await expect(createExpenseWithGroup({ draft, header, payload })).resolves.toEqual(ack);

    expect(rpc).toHaveBeenCalledWith(
      "create_group",
      {
        p_group_id: draft.groupId,
        p_profile_ct: "\\x01",
        p_member_ids: [BRUNO],
        p_wraps: [],
        p_commitment: `\\x${"00".repeat(32)}`,
        p_signature: `\\x${"00".repeat(64)}`,
        p_creator_generation: 1,
      },
      expect.any(Function),
    );
    expect(commit).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(11);
    expect(createExpense).toHaveBeenCalledWith({ groupId: draft.groupId, clientId: draft.clientId, header, payload });
  });

  it("adopts the earlier group when its sealed profile matches the draft, without replacing its key", async () => {
    respond({ create_group: new RequestError("invalid_argument"), ...createdGroup() });

    await expect(createExpenseWithGroup({ draft, header, payload })).resolves.toEqual(ack);

    expect(rpc).toHaveBeenCalledWith(
      "get_group_ledger_metadata",
      {
        p_group_id: draft.groupId,
        p_chat_version: 1,
      },
      expect.any(Function),
    );
    expect(commit).not.toHaveBeenCalled();
    expect(loadGroupKeys).toHaveBeenCalledTimes(1);
    expect(notify).not.toHaveBeenCalled();
    expect(createExpense).toHaveBeenCalledTimes(1);
  });

  it("keeps the server's refusal when the existing group is not this draft's", async () => {
    for (const other of [createdGroup({ name: "Outra viagem" }), createdGroup({ invited: [BRUNO, CARLA] })]) {
      const refusal = new RequestError("invalid_argument");
      respond({ ...other, create_group: refusal });
      await expect(createExpenseWithGroup({ draft, header, payload })).rejects.toBe(refusal);
    }
    respond({
      create_group: new RequestError("invalid_argument"),
      get_group_ledger_metadata: new RequestError("not_a_member"),
    });
    await expect(createExpenseWithGroup({ draft, header, payload })).rejects.toMatchObject({
      code: "invalid_argument",
    });
    expect(loadGroupKeys).toHaveBeenCalledTimes(1);
    expect(createExpense).not.toHaveBeenCalled();
  });

  it("does not call the save refused when the group it may have made cannot be read", async () => {
    respond({
      ...createdGroup(),
      create_group: new RequestError("invalid_argument"),
      get_group_ledger_metadata: new RequestError("network"),
    });

    await expect(createExpenseWithGroup({ draft, header, payload })).rejects.toMatchObject({ code: "network" });
    expect(createExpense).not.toHaveBeenCalled();
  });

  it("reports that the group exists when its first expense fails", async () => {
    respond({ create_group: { groupId: draft.groupId, ledgerVersion: 2, eventId: null } });
    const failure = new RequestError("network");
    vi.mocked(createExpense).mockRejectedValue(failure);

    await expect(createExpenseWithGroup({ draft, header, payload })).rejects.toMatchObject({
      code: "group_created_expense_failed",
      cause: failure,
    });
    expect(commit).toHaveBeenCalledTimes(1);
  });
});
