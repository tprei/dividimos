import { beforeEach, describe, expect, it, vi } from "vitest";
import { generateSymmetricKeyBytes, importAeadKey } from "@/keys/infrastructure/encryption";
import { fromPgBytea, toPgBytea } from "@/shared/kernel/bytes";
import type { UnlockedAccount } from "@/keys/infrastructure/key-storage";
import { openOwnPix, sealGroupPix, sealOwnPix } from "@/settlements/infrastructure/pix-key-format";
import type { GroupPixCiphertext, PixVaultV1 } from "../domain/pix-key";
import { generatePixCopiaECola } from "@/settlements/domain/pix-code";
import { useAppStore } from "@/store/app-store";
import { useKeyStore } from "@/keys/application/keys-store";
import type { GroupSnapshot, GroupMember } from "@/groups/domain/group";
import type { LedgerReadStatus } from "@/ledger/domain/read-status";
import type { BalanceRow } from "@/ledger/domain/balances";
import type { Me } from "@/people/domain/person";
import { generateSelfPixCode, openPixCode, publishGroupPix, loadMyPix, loadMyPixCopies, saveMyPix } from "./pix-keys";
import { completeOnboarding } from "@/account/application/finish-onboarding";
import { RequestError } from "@/shared/kernel/request-error";
import { currentSession, startNewSession } from "@/shared/backend/session";

const {
  rpcMock,
  epochKeyMock,
  currentEpochKeyMock,
  ensureAccountKeysMock,
  supersedeHeldAccountMock,
  sessionUserIdMock,
} = vi.hoisted(() => ({
  rpcMock: vi.fn(),
  epochKeyMock: vi.fn(),
  currentEpochKeyMock: vi.fn(),
  ensureAccountKeysMock: vi.fn(),
  supersedeHeldAccountMock: vi.fn(),
  sessionUserIdMock: vi.fn(),
}));

vi.mock("@/shared/backend/rpc", () => ({
  rpc: rpcMock,
  rpcVoid: rpcMock,
}));
vi.mock("@/keys/application/unlock-account", () => ({
  sessionUserId: sessionUserIdMock,
  supersedeHeldAccount: supersedeHeldAccountMock,
  unlockAccountKeys: ensureAccountKeysMock,
}));
vi.mock("@/keys/application/load-group-keys", () => ({
  currentEpochKey: currentEpochKeyMock,
}));
vi.mock("@/keys/application/epoch-keys", () => ({
  epochKey: epochKeyMock,
}));
vi.mock("@/keys/application/rotate-group-key", () => ({
  withCurrentEpoch: (_groupId: string, write: () => Promise<unknown>) => write(),
}));

const ME_ID = "11111111-1111-4111-8111-111111111111";
const PAYEE_ID = "22222222-2222-4222-8222-222222222222";
const GROUP_ID = "33333333-3333-4333-8333-333333333333";
const RANDOM_KEY = "0f1e2d3c-4b5a-6978-8976-a5b4c3d2e1f0";
const PIX: PixVaultV1 = { v: 1, type: "random", key: RANDOM_KEY };

const ME: Me = {
  id: ME_ID,
  handle: "alice",
  name: "Alice",
  avatarUrl: null,
  isBot: false,
  email: "alice@example.com",
  onboarded: true,
  notificationPreferences: {},
};

interface Fixture {
  account: UnlockedAccount;
  groupKey: CryptoKey;
  ownCt: string;
  groupCt: string;
}

let fixturePromise: Promise<Fixture> | null = null;

function fixture(): Promise<Fixture> {
  fixturePromise ??= (async () => {
    const selfKey = await importAeadKey(generateSymmetricKeyBytes());
    const groupKey = await importAeadKey(generateSymmetricKeyBytes());
    const account: UnlockedAccount = {
      userId: ME_ID,
      generation: 1,
      identityPublicRaw: new Uint8Array(32),
      encryptionPublicRaw: new Uint8Array(32),
      signingKey: selfKey,
      decryptionKey: selfKey,
      selfDataKey: selfKey,
      receiptDigestKey: new Uint8Array(32),
      vendorDataKey: await importAeadKey(generateSymmetricKeyBytes()),
    };
    return {
      account,
      groupKey,
      ownCt: toPgBytea(await sealOwnPix(account, PIX)),
      groupCt: toPgBytea(
        await sealGroupPix({ groupId: GROUP_ID, userId: PAYEE_ID, epoch: 1, key: groupKey, pix: PIX }),
      ),
    };
  })();
  return fixturePromise;
}

function member(userId: string, name: string, status: GroupMember["status"] = "accepted"): GroupMember {
  return {
    groupId: GROUP_ID,
    userId,
    status,
    invitedBy: null,
    acceptedAt: status === "accepted" ? "2026-01-02T00:00:00Z" : null,
    user: { id: userId, handle: `${name.toLowerCase()}-handle`, name, avatarUrl: null, isBot: false },
  };
}

function seedGroup(
  overrides: {
    read?: LedgerReadStatus;
    balances?: BalanceRow[];
    members?: GroupMember[];
  } = {},
): void {
  const balances = overrides.balances ?? [
    { kind: "user", participantId: ME_ID, netCents: -800 },
    { kind: "user", participantId: PAYEE_ID, netCents: 800 },
  ];
  const snapshot: GroupSnapshot = {
    group: {
      id: GROUP_ID,
      kind: "group",
      name: "Viagem",
      creatorId: ME_ID,
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 4,
      createdAt: "2026-01-01T00:00:00Z",
    },
    dmCounterparty: null,
    dmState: "normal",
    members: overrides.members ?? [member(ME_ID, "Alice"), member(PAYEE_ID, "Bruno")],
    balances,
    guests: [],
    settlements: [],
    recentExpenses: [],
    expenseCount: 1,
    lastEventId: 3,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: "2026-01-02T00:00:00Z",
    pairwiseEdges: [],
    archivedAt: null,
    financialHistorySharedAt: null,
    formerGuests: [],
    formerMembers: [],
  };
  useAppStore.setState({
    me: ME,
    groups: { [GROUP_ID]: snapshot },
    groupOrder: [GROUP_ID],
    ledgerRead: { [GROUP_ID]: overrides.read ?? { kind: "ready", lastSeq: 4 } },
  });
}

function mockRpc(handlers: Record<string, unknown>, during?: () => void): void {
  rpcMock.mockImplementation(
    async (name: string, _args: unknown, decode?: (raw: unknown) => { ok: boolean; value?: unknown }) => {
      if (!Object.hasOwn(handlers, name)) throw new Error(`unexpected rpc ${name}`);
      during?.();
      const value = handlers[name];
      if (decode === undefined) return value;
      const decoded = decode(value);
      if (!decoded.ok) throw new RequestError("invalid_wire");
      return decoded.value;
    },
  );
}

async function expectPixRefusal(promise: Promise<string>, status: number, message: string): Promise<void> {
  await expect(promise).rejects.toMatchObject({ name: "PixRequestError", status, message });
}

beforeEach(async () => {
  const { groupKey } = await fixture();
  useAppStore.getState().reset();
  useKeyStore.getState().reset();
  useKeyStore.getState().setAccount((await fixture()).account);
  rpcMock.mockReset();
  epochKeyMock.mockReset();
  epochKeyMock.mockResolvedValue(groupKey);
  currentEpochKeyMock.mockReset();
  currentEpochKeyMock.mockResolvedValue({ epoch: 1, key: groupKey });
  ensureAccountKeysMock.mockReset().mockResolvedValue(undefined);
  supersedeHeldAccountMock.mockReset();
  sessionUserIdMock.mockReset().mockResolvedValue(ME_ID);
});

describe("generateSelfPixCode", () => {
  it("builds the copia e cola from the own vault and the profile name", async () => {
    useAppStore.setState({ me: ME });
    mockRpc({ get_my_pix: { ct: (await fixture()).ownCt } });

    await expect(generateSelfPixCode({ amountCents: 1500 })).resolves.toBe(
      generatePixCopiaECola({
        pixKey: RANDOM_KEY,
        merchantName: "Alice",
        merchantCity: "SAO PAULO",
        amountCents: 1500,
      }),
    );
  });

  it("names the owner by handle when the profile name has no character a bank can read", async () => {
    useAppStore.setState({ me: { ...ME, name: "🌻", handle: "iracema_falcao" } });
    mockRpc({ get_my_pix: { ct: (await fixture()).ownCt } });

    await expect(generateSelfPixCode({ amountCents: 1792 })).resolves.toBe(
      "00020126580014br.gov.bcb.pix01360f1e2d3c-4b5a-6978-8976-a5b4c3d2e1f0520400005303986540517.925802BR" +
        "5914iracema_falcao6009SAO PAULO62070503***6304041F",
    );
  });

  it("refuses an unsigned browser with 401", async () => {
    await expectPixRefusal(generateSelfPixCode({ amountCents: 500 }), 401, "Não autenticado");
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("refuses invalid amounts with 400", async () => {
    useAppStore.setState({ me: ME });
    for (const amountCents of [0, -100, 12.5, 100_000_00 + 1]) {
      await expectPixRefusal(generateSelfPixCode({ amountCents }), 400, "Valor invalido");
    }
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("maps a missing own key to the owner refusal", async () => {
    useAppStore.setState({ me: ME });
    mockRpc({ get_my_pix: { ct: null } });

    await expectPixRefusal(generateSelfPixCode({ amountCents: 500 }), 404, "Voce nao tem chave Pix configurada");
  });

  it("maps a locked account to account_locked", async () => {
    useAppStore.setState({ me: ME });
    useKeyStore.getState().reset();
    mockRpc({ get_my_pix: { ct: (await fixture()).ownCt } });

    await expect(generateSelfPixCode({ amountCents: 500 })).rejects.toMatchObject({ code: "account_locked" });
  });

  it("maps a corrupted own ciphertext to 500", async () => {
    useAppStore.setState({ me: ME });
    mockRpc({ get_my_pix: { ct: "\\x00112233445566778899aabbccddeeff0011" } });

    await expectPixRefusal(generateSelfPixCode({ amountCents: 500 }), 500, "Erro ao processar sua chave Pix");
  });

  it("surfaces the vault rate limit as 429", async () => {
    useAppStore.setState({ me: ME });
    rpcMock.mockRejectedValue(new RequestError("pix_rate_limited"));

    await expectPixRefusal(
      generateSelfPixCode({ amountCents: 500 }),
      429,
      "Muitas requisições. Tente novamente em alguns segundos.",
    );
  });
});

/** The two halves of a payment code in one go, as a dialog that never changes the amount would use them. */
async function payCode({ amountCents, ...payee }: Parameters<typeof openPixCode>[0] & { amountCents: number }) {
  return (await openPixCode(payee))(amountCents);
}

describe("openPixCode", () => {
  it("builds the payee's code across the exact open edge", async () => {
    seedGroup();
    mockRpc({ get_group_pix: { epoch: 1, ct: (await fixture()).groupCt } });

    await expect(payCode({ groupId: GROUP_ID, recipientUserId: PAYEE_ID, amountCents: 800 })).resolves.toBe(
      generatePixCopiaECola({ pixKey: RANDOM_KEY, merchantName: "Bruno", merchantCity: "SAO PAULO", amountCents: 800 }),
    );
    expect(JSON.stringify(useAppStore.getState())).not.toContain(RANDOM_KEY);
  });

  it("names the payee by handle when only punctuation of their name can be read", async () => {
    const payee = member(PAYEE_ID, "(李娜)");
    seedGroup({ members: [member(ME_ID, "Alice"), { ...payee, user: { ...payee.user, handle: "lina_bh_2025" } }] });
    mockRpc({ get_group_pix: { epoch: 1, ct: (await fixture()).groupCt } });

    await expect(payCode({ groupId: GROUP_ID, recipientUserId: PAYEE_ID, amountCents: 800 })).resolves.toContain(
      "5912lina_bh_20256009SAO PAULO",
    );
  });

  it("collects through the own key inside the group without an edge", async () => {
    seedGroup({ balances: [] });
    mockRpc({ get_my_pix: { ct: (await fixture()).ownCt } });

    await expect(payCode({ groupId: GROUP_ID, recipientUserId: ME_ID, amountCents: 300 })).resolves.toBe(
      generatePixCopiaECola({ pixKey: RANDOM_KEY, merchantName: "Alice", merchantCity: "SAO PAULO", amountCents: 300 }),
    );
  });

  it("names the collector by handle when their name has no character a bank can read", async () => {
    seedGroup({ balances: [] });
    useAppStore.setState({ me: { ...ME, name: "🌻", handle: "iracema_falcao" } });
    mockRpc({ get_my_pix: { ct: (await fixture()).ownCt } });

    await expect(payCode({ groupId: GROUP_ID, recipientUserId: ME_ID, amountCents: 300 })).resolves.toContain(
      "5914iracema_falcao6009SAO PAULO",
    );
  });

  it("refuses when the payee edge shrinks while the vault is read", async () => {
    seedGroup();
    mockRpc({ get_group_pix: { epoch: 1, ct: (await fixture()).groupCt } }, () =>
      seedGroup({
        balances: [
          { kind: "user", participantId: ME_ID, netCents: -300 },
          { kind: "user", participantId: PAYEE_ID, netCents: 300 },
        ],
      }),
    );

    await expectPixRefusal(
      payCode({ groupId: GROUP_ID, recipientUserId: PAYEE_ID, amountCents: 800 }),
      403,
      "Acesso negado",
    );
  });

  it("refuses when a staged fact lands while the vault is read", async () => {
    seedGroup();
    mockRpc({ get_group_pix: { epoch: 1, ct: (await fixture()).groupCt } }, () =>
      useAppStore.setState({ ledgerRead: { [GROUP_ID]: { kind: "ready", lastSeq: 4, pending: true } } }),
    );

    await expect(payCode({ groupId: GROUP_ID, recipientUserId: PAYEE_ID, amountCents: 800 })).rejects.toMatchObject({
      code: "network",
    });
  });

  it("refuses when the payee leaves the group while the vault is read", async () => {
    seedGroup();
    mockRpc({ get_group_pix: { epoch: 1, ct: (await fixture()).groupCt } }, () =>
      seedGroup({ members: [member(ME_ID, "Alice")] }),
    );

    await expectPixRefusal(
      payCode({ groupId: GROUP_ID, recipientUserId: PAYEE_ID, amountCents: 800 }),
      403,
      "Acesso negado",
    );
  });

  it("refuses a group the viewer does not hold as an accepted member", async () => {
    useAppStore.setState({ me: ME });
    await expectPixRefusal(
      payCode({ groupId: GROUP_ID, recipientUserId: PAYEE_ID, amountCents: 100 }),
      403,
      "Acesso negado",
    );

    seedGroup({ members: [member(ME_ID, "Alice", "invited"), member(PAYEE_ID, "Bruno")] });
    await expectPixRefusal(
      payCode({ groupId: GROUP_ID, recipientUserId: PAYEE_ID, amountCents: 100 }),
      403,
      "Acesso negado",
    );
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("reads the key once however often the amount changes", async () => {
    seedGroup();
    mockRpc({ get_group_pix: { epoch: 1, ct: (await fixture()).groupCt } });

    const codeFor = await openPixCode({ groupId: GROUP_ID, recipientUserId: PAYEE_ID });
    const codes = [800, 400, 1].map(codeFor);

    expect(codes).toEqual(
      [800, 400, 1].map((amountCents) =>
        generatePixCopiaECola({ pixKey: RANDOM_KEY, merchantName: "Bruno", merchantCity: "SAO PAULO", amountCents }),
      ),
    );
    expect(rpcMock).toHaveBeenCalledTimes(1);
  });

  it("stops making codes once the debt shrinks, the overlay is pending or someone else signs in", async () => {
    seedGroup();
    mockRpc({ get_group_pix: { epoch: 1, ct: (await fixture()).groupCt } });
    const codeFor = await openPixCode({ groupId: GROUP_ID, recipientUserId: PAYEE_ID });

    expect(() => codeFor(801)).toThrow("Acesso negado");
    expect(() => codeFor(0)).toThrow("Dados inválidos");
    expect(() => codeFor(100_000_00 + 1)).toThrow("Dados inválidos");

    useAppStore.setState({ ledgerRead: { [GROUP_ID]: { kind: "ready", lastSeq: 4, pending: true } } });
    expect(() => codeFor(800)).toThrow(RequestError);

    seedGroup();
    expect(codeFor(800)).toContain("br.gov.bcb.pix");
    startNewSession();
    expect(() => codeFor(800)).toThrow("Não autenticado");
  });

  it("makes a bill's code up to what the two nets leave open, with no simplified edge between them", async () => {
    const DANI_ID = "44444444-4444-4444-8444-444444444444";
    const BIA_ID = "55555555-5555-4555-8555-555555555555";
    // After half of a bill: the simplified debts send Dani to Caio and leave nothing from Marina to him.
    seedGroup({
      balances: [
        { kind: "user", participantId: ME_ID, netCents: -4900 },
        { kind: "user", participantId: DANI_ID, netCents: -6000 },
        { kind: "user", participantId: PAYEE_ID, netCents: 5900 },
        { kind: "user", participantId: BIA_ID, netCents: 5000 },
      ],
    });
    mockRpc({ get_group_pix: { epoch: 1, ct: (await fixture()).groupCt } });
    const payee = { groupId: GROUP_ID, recipientUserId: PAYEE_ID };

    await expect(payCode({ ...payee, forBill: true, amountCents: 2100 })).resolves.toBe(
      generatePixCopiaECola({
        pixKey: RANDOM_KEY,
        merchantName: "Bruno",
        merchantCity: "SAO PAULO",
        amountCents: 2100,
      }),
    );
    await expectPixRefusal(payCode({ ...payee, amountCents: 2100 }), 403, "Acesso negado");
    await expectPixRefusal(payCode({ ...payee, forBill: true, amountCents: 4901 }), 403, "Acesso negado");
  });

  it("refuses invalid input with 400 before touching the vault", async () => {
    seedGroup();
    await expectPixRefusal(
      payCode({ groupId: "", recipientUserId: PAYEE_ID, amountCents: 100 }),
      400,
      "Dados inválidos",
    );
    await expectPixRefusal(
      payCode({ groupId: GROUP_ID, recipientUserId: "", amountCents: 100 }),
      400,
      "Dados inválidos",
    );
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("refuses while the projection is not ready", async () => {
    seedGroup({ read: { kind: "loading" } });
    await expect(payCode({ groupId: GROUP_ID, recipientUserId: PAYEE_ID, amountCents: 100 })).rejects.toMatchObject({
      code: "network",
    });
  });

  it("refuses a pending overlay until the server's fold confirms it", async () => {
    seedGroup({ read: { kind: "ready", lastSeq: 3, pending: true } });
    await expect(payCode({ groupId: GROUP_ID, recipientUserId: PAYEE_ID, amountCents: 100 })).rejects.toMatchObject({
      code: "network",
    });
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("refuses a cached paint, which is visible but never payable", async () => {
    seedGroup({ read: { kind: "stale", lastSeq: 3 } });
    await expect(payCode({ groupId: GROUP_ID, recipientUserId: PAYEE_ID, amountCents: 100 })).rejects.toMatchObject({
      code: "network",
    });
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("reports a locked group instead of a payable guess", async () => {
    seedGroup({ read: { kind: "locked", blockedAtSeq: 3 } });
    await expect(payCode({ groupId: GROUP_ID, recipientUserId: PAYEE_ID, amountCents: 100 })).rejects.toMatchObject({
      code: "group_locked",
    });
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("never reads the key of someone the viewer owes nothing", async () => {
    seedGroup({ balances: [] });
    await expectPixRefusal(
      payCode({ groupId: GROUP_ID, recipientUserId: PAYEE_ID, amountCents: 100 }),
      403,
      "Acesso negado",
    );
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("refuses a payee who is not an accepted member", async () => {
    seedGroup({ members: [member(ME_ID, "Alice"), member(PAYEE_ID, "Bruno", "invited")] });
    await expectPixRefusal(
      payCode({ groupId: GROUP_ID, recipientUserId: PAYEE_ID, amountCents: 100 }),
      403,
      "Acesso negado",
    );
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("maps a missing payee key to the recipient refusal", async () => {
    seedGroup();
    mockRpc({ get_group_pix: null });

    await expectPixRefusal(
      payCode({ groupId: GROUP_ID, recipientUserId: PAYEE_ID, amountCents: 800 }),
      404,
      "Destinatário sem chave Pix configurada",
    );
  });

  it("maps a missing epoch key to group_locked", async () => {
    seedGroup();
    epochKeyMock.mockResolvedValue(null);
    mockRpc({ get_group_pix: { epoch: 1, ct: (await fixture()).groupCt } });

    await expect(payCode({ groupId: GROUP_ID, recipientUserId: PAYEE_ID, amountCents: 800 })).rejects.toMatchObject({
      code: "group_locked",
    });
  });

  it("maps a corrupted payee ciphertext to 500", async () => {
    seedGroup();
    mockRpc({ get_group_pix: { epoch: 1, ct: "\\x00112233445566778899aabbccddeeff0011" } });

    await expectPixRefusal(
      payCode({ groupId: GROUP_ID, recipientUserId: PAYEE_ID, amountCents: 800 }),
      500,
      "Erro ao processar chave Pix do destinatário",
    );
  });

  it("returns nothing when the request is aborted mid-flight", async () => {
    seedGroup();
    mockRpc({ get_group_pix: { epoch: 1, ct: (await fixture()).groupCt } });

    const controller = new AbortController();
    const pending = payCode({
      groupId: GROUP_ID,
      recipientUserId: PAYEE_ID,
      amountCents: 800,
      signal: controller.signal,
    });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });

    const aborted = new AbortController();
    aborted.abort();
    await expect(
      payCode({ groupId: GROUP_ID, recipientUserId: PAYEE_ID, amountCents: 800, signal: aborted.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  it("rechecks the session before returning the code", async () => {
    seedGroup();
    rpcMock.mockImplementation(async () => {
      startNewSession();
      return { epoch: 1, ct: (await fixture()).groupCt };
    });

    await expectPixRefusal(
      payCode({ groupId: GROUP_ID, recipientUserId: PAYEE_ID, amountCents: 800 }),
      401,
      "Não autenticado",
    );
  });
});

describe("completeOnboarding", () => {
  it("seals the key under the account and decodes the ack", async () => {
    mockRpc({ complete_onboarding: { kind: "completed" } });

    await expect(
      completeOnboarding({ expectedUserId: ME_ID, handle: "  Chaveada ", name: " Chaveada ", pix: PIX }),
    ).resolves.toEqual({ kind: "completed" });

    const call = rpcMock.mock.calls[0];
    if (call === undefined) throw new Error("complete_onboarding was not called");
    const args = call[1] as { p_handle: string; p_name: string; p_pix_ct: string };
    expect(args.p_handle).toBe("chaveada");
    expect(args.p_name).toBe("Chaveada");
    await expect(openOwnPix((await fixture()).account, fromPgBytea(args.p_pix_ct))).resolves.toEqual(PIX);
  });

  it("passes already_completed through", async () => {
    mockRpc({ complete_onboarding: { kind: "already_completed" } });

    await expect(
      completeOnboarding({ expectedUserId: ME_ID, handle: "chaveada", name: "Chaveada", pix: PIX }),
    ).resolves.toEqual({ kind: "already_completed" });
  });

  it("finishes without unlocking the account and sends no Pix ciphertext", async () => {
    useKeyStore.getState().reset();
    mockRpc({ complete_onboarding: { kind: "completed" } });

    await expect(
      completeOnboarding({ expectedUserId: ME_ID, handle: "sem_chave", name: "Sem Chave", pix: null }),
    ).resolves.toEqual({ kind: "completed" });

    expect(rpcMock).toHaveBeenCalledExactlyOnceWith(
      "complete_onboarding",
      { p_handle: "sem_chave", p_name: "Sem Chave", p_pix_ct: null },
      expect.any(Function),
    );
    expect(ensureAccountKeysMock).not.toHaveBeenCalled();
  });

  it("rejects invalid handle and name locally without a request", async () => {
    await expect(
      completeOnboarding({ expectedUserId: ME_ID, handle: "ab", name: "Chaveada", pix: null }),
    ).rejects.toMatchObject({ code: "invalid_handle" });
    await expect(
      completeOnboarding({ expectedUserId: ME_ID, handle: "chaveada", name: "", pix: null }),
    ).rejects.toMatchObject({ code: "invalid_name" });
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("requires an unlocked account", async () => {
    useKeyStore.getState().reset();

    await expect(
      completeOnboarding({ expectedUserId: ME_ID, handle: "chaveada", name: "Chaveada", pix: PIX }),
    ).rejects.toMatchObject({ code: "account_locked" });
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("does not start onboarding if the session changed during the session read", async () => {
    sessionUserIdMock.mockImplementation(async () => {
      startNewSession();
      return ME_ID;
    });

    await expect(
      completeOnboarding({ expectedUserId: ME_ID, handle: "chaveada", name: "Chaveada", pix: null }),
    ).rejects.toMatchObject({ code: "unauthenticated" });
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("does not dispatch sealed Pix after the session changed during encryption", async () => {
    const encrypt = crypto.subtle.encrypt.bind(crypto.subtle);
    const seal = vi.spyOn(crypto.subtle, "encrypt").mockImplementationOnce(async (...args) => {
      startNewSession();
      return encrypt(...args);
    });
    try {
      await expect(
        completeOnboarding({ expectedUserId: ME_ID, handle: "chaveada", name: "Chaveada", pix: PIX }),
      ).rejects.toMatchObject({ code: "unauthenticated" });
      expect(rpcMock).not.toHaveBeenCalled();
    } finally {
      seal.mockRestore();
    }
  });

  it("rechecks the session after the request", async () => {
    rpcMock.mockImplementation(async () => {
      startNewSession();
      return { kind: "completed" };
    });

    await expect(
      completeOnboarding({ expectedUserId: ME_ID, handle: "chaveada", name: "Chaveada", pix: PIX }),
    ).rejects.toMatchObject({ code: "unauthenticated" });
  });

  it("ensures the account keys before a first save seals the key", async () => {
    useKeyStore.getState().reset();
    ensureAccountKeysMock.mockImplementationOnce(async () => {
      useKeyStore.getState().setAccount((await fixture()).account);
    });
    mockRpc({ complete_onboarding: { kind: "completed" } });

    await expect(
      completeOnboarding({ expectedUserId: ME_ID, handle: "chaveada", name: "Chaveada", pix: PIX }),
    ).resolves.toEqual({ kind: "completed" });

    expect(ensureAccountKeysMock).toHaveBeenCalledWith(ME_ID);
    expect(rpcMock).toHaveBeenCalledWith("complete_onboarding", expect.anything(), expect.any(Function));
  });

  it("refuses a session that is not the expected user before any request", async () => {
    sessionUserIdMock.mockResolvedValue("44444444-4444-4444-8444-444444444444");

    await expect(
      completeOnboarding({ expectedUserId: ME_ID, handle: "chaveada", name: "Chaveada", pix: PIX }),
    ).rejects.toMatchObject({ code: "unauthenticated" });
    await expect(
      completeOnboarding({ expectedUserId: ME_ID, handle: "chaveada", name: "Chaveada", pix: null }),
    ).rejects.toMatchObject({ code: "unauthenticated" });
    expect(rpcMock).not.toHaveBeenCalled();
    expect(ensureAccountKeysMock).not.toHaveBeenCalled();
  });
});

describe("publishGroupPix", () => {
  async function heldCopy({ pix = PIX, epoch = 3 }): Promise<GroupPixCiphertext> {
    const { groupKey } = await fixture();
    return {
      epoch,
      ct: toPgBytea(await sealGroupPix({ groupId: GROUP_ID, userId: ME_ID, epoch, key: groupKey, pix })),
    };
  }

  it("sends nothing to a group whose copy opens to the same key", async () => {
    const { groupKey, ownCt } = await fixture();
    currentEpochKeyMock.mockResolvedValue({ epoch: 3, key: groupKey });

    await expect(publishGroupPix(GROUP_ID, { pix: PIX, ct: fromPgBytea(ownCt) }, await heldCopy({}))).resolves.toBe(3);
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it.each([
    ["from an earlier epoch", () => heldCopy({ epoch: 2 })],
    ["of another key", () => heldCopy({ pix: { v: 1, type: "email", key: "nova@exemplo.com" } })],
    ["that does not open", async () => ({ epoch: 3, ct: "\\x00112233445566778899aabbccddeeff0011" })],
  ])("replaces a copy %s", async (_copy, held) => {
    const { groupKey, ownCt } = await fixture();
    currentEpochKeyMock.mockResolvedValue({ epoch: 3, key: groupKey });
    mockRpc({ put_group_pix: null });

    await expect(publishGroupPix(GROUP_ID, { pix: PIX, ct: fromPgBytea(ownCt) }, await held())).resolves.toBe(3);
    expect(rpcMock).toHaveBeenCalledExactlyOnceWith(
      "put_group_pix",
      expect.objectContaining({ p_epoch: 3, p_own_ct: ownCt }),
    );
  });

  it("binds the group post to the own ciphertext and returns the epoch it sealed under", async () => {
    const { groupKey, ownCt } = await fixture();
    currentEpochKeyMock.mockResolvedValue({ epoch: 3, key: groupKey });
    mockRpc({ put_group_pix: null });

    await expect(publishGroupPix(GROUP_ID, { pix: PIX, ct: fromPgBytea(ownCt) })).resolves.toBe(3);
    expect(rpcMock).toHaveBeenCalledWith("put_group_pix", {
      p_group_id: GROUP_ID,
      p_epoch: 3,
      p_ct: expect.any(String),
      p_own_ct: ownCt,
    });
  });
});

describe("loadMyPixCopies", () => {
  it("returns the copy of each group and refuses a malformed answer", async () => {
    mockRpc({ get_my_pix_copies: [{ groupId: GROUP_ID, epoch: 2, ct: "\\xaa" }] });
    await expect(loadMyPixCopies()).resolves.toEqual(new Map([[GROUP_ID, { epoch: 2, ct: "\\xaa" }]]));

    mockRpc({ get_my_pix_copies: [{ groupId: GROUP_ID, epoch: 0, ct: "\\xaa" }] });
    await expect(loadMyPixCopies()).rejects.toMatchObject({ code: "invalid_wire" });
  });
});

describe("loadMyPix", () => {
  it("returns the own key with the exact ciphertext the server holds", async () => {
    const { ownCt } = await fixture();
    mockRpc({ get_my_pix: { ct: ownCt } });

    await expect(loadMyPix()).resolves.toEqual({
      kind: "ready",
      pix: PIX,
      hint: "0f1e2d3c...e1f0",
      ct: fromPgBytea(ownCt),
    });
  });
});

describe("saveMyPix", () => {
  it("posts only the own ciphertext, its owner and the copy it replaces, never group rows", async () => {
    const first = await saveMyPix(PIX, null);
    const second = await saveMyPix(PIX, first.ct);

    expect(first.pix).toEqual(PIX);
    const owned = { p_account_generation: 1, p_owner_id: ME_ID };
    expect(rpcMock.mock.calls).toEqual([
      ["put_my_pix", { ...owned, p_ct: toPgBytea(first.ct), p_expected_ct: null }],
      ["put_my_pix", { ...owned, p_ct: toPgBytea(second.ct), p_expected_ct: toPgBytea(first.ct) }],
    ]);
  });

  it("refuses to seal while the held account is withheld, before any request", async () => {
    useKeyStore.getState().setAccount(null);
    useKeyStore.getState().setStatus("unknown");

    await expect(saveMyPix(PIX, null)).rejects.toMatchObject({ code: "account_locked" });

    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("marks the held account superseded when the server refuses its generation", async () => {
    rpcMock.mockRejectedValueOnce(new RequestError("stale_account_key"));

    await expect(saveMyPix(PIX, null)).rejects.toMatchObject({ code: "stale_account_key" });

    expect(supersedeHeldAccountMock).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ userId: ME_ID, generation: 1 }),
      currentSession(),
    );
  });

  it("leaves the held account alone when the server refuses for another reason", async () => {
    rpcMock.mockRejectedValueOnce(new RequestError("invalid_argument"));

    await expect(saveMyPix(PIX, null)).rejects.toMatchObject({ code: "invalid_argument" });

    expect(supersedeHeldAccountMock).not.toHaveBeenCalled();
  });
});
