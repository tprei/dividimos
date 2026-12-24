import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateSymmetricKeyBytes, importAeadKey } from "@/keys/infrastructure/encryption";
import type { UnlockedAccount } from "@/keys/infrastructure/key-storage";
import { pixHint, type PixVaultV1 } from "@/settlements/infrastructure/pix-key-format";
import { useAppStore } from "@/store/app-store";
import { useKeyStore } from "@/keys/application/keys-store";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { GroupMember } from "@/groups/domain/group";
import type { Me } from "@/people/domain/person";
import type { OwnPixOutcome } from "./pix-keys";
import { LedgerError } from "@/shared/kernel/request-error";
import { attachPixVaultSync, refreshOwnPix, saveVaultProfilePix } from "./keep-pix-shared";

const { authState, readMyPixMock, saveMyPixMock, publishGroupPixMock } = vi.hoisted(() => ({
  authState: { generation: 1 },
  readMyPixMock: vi.fn(),
  saveMyPixMock: vi.fn(),
  publishGroupPixMock: vi.fn(),
}));

vi.mock("@/shared/backend/session", () => ({
  getAuthGeneration: () => authState.generation,
}));
vi.mock("@/keys/application/load-group-keys", () => ({
  currentEpochKey: vi.fn(),
  epochKey: vi.fn(),
}));
vi.mock("@/keys/application/rotate-group-key", () => ({
  withCurrentEpoch: vi.fn(),
}));
vi.mock("./pix-keys", () => ({
  readMyPix: readMyPixMock,
  saveMyPix: saveMyPixMock,
  publishGroupPix: publishGroupPixMock,
}));

const ME_ID = "11111111-1111-4111-8111-111111111111";
const PAYEE_ID = "22222222-2222-4222-8222-222222222222";
const GROUP_ID = "33333333-3333-4333-8333-333333333333";
const OTHER_GROUP_ID = "44444444-4444-4444-8444-444444444444";
const THIRD_GROUP_ID = "55555555-5555-4555-8555-555555555555";
const PIX: PixVaultV1 = { v: 1, type: "random", key: "0f1e2d3c-4b5a-6978-8976-a5b4c3d2e1f0" };
const HINT = pixHint(PIX);
const READY = { kind: "ready", type: "random", hint: HINT } as const;
const CT_A = new Uint8Array([1]);
const CT_B = new Uint8Array([2]);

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

async function unlockedAccount(userId: string): Promise<UnlockedAccount> {
  const key = await importAeadKey(generateSymmetricKeyBytes());
  return {
    userId,
    generation: 1,
    identityPublicRaw: new Uint8Array(32),
    encryptionPublicRaw: new Uint8Array(32),
    signingKey: key,
    decryptionKey: key,
    selfDataKey: key,
    receiptDigestKey: new Uint8Array(32),
    vendorDataKey: await importAeadKey(generateSymmetricKeyBytes()),
  };
}

function member(groupId: string, userId: string, status: GroupMember["status"]): GroupMember {
  return {
    groupId,
    userId,
    status,
    invitedBy: null,
    acceptedAt: status === "accepted" ? "2026-01-02T00:00:00Z" : null,
    user: { id: userId, handle: "pessoa", name: "Pessoa", avatarUrl: null, isBot: false },
  };
}

function snapshot(groupId: string, myStatus: GroupMember["status"] = "accepted"): GroupSnapshot {
  return {
    group: {
      id: groupId,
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
    members: [member(groupId, ME_ID, myStatus), member(groupId, PAYEE_ID, "accepted")],
    balances: [],
    guests: [],
    settlements: [],
    recentExpenses: [],
    expenseCount: 0,
    lastEventId: 0,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: "2026-01-01T00:00:00Z",
    pairwiseEdges: [],
    archivedAt: null,
    financialHistorySharedAt: null,
    formerGuests: [],
    formerMembers: [],
  };
}

let detach: (() => void) | undefined;

beforeEach(async () => {
  vi.resetAllMocks();
  authState.generation += 1;
  readMyPixMock.mockResolvedValue({ kind: "ready", pix: PIX, hint: HINT, ct: CT_A });
  saveMyPixMock.mockImplementation(async (pix: PixVaultV1) => ({ pix, ct: CT_B }));
  publishGroupPixMock.mockResolvedValue(1);
  useAppStore.getState().reset();
  useAppStore.setState({ me: ME });
  useKeyStore.getState().reset();
  useKeyStore.setState({ status: "ready", userId: ME_ID, account: await unlockedAccount(ME_ID) });
});

afterEach(() => {
  detach?.();
  detach = undefined;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("refreshOwnPix", () => {
  it("maps a ready read to the own status without keeping the key", async () => {
    await refreshOwnPix();

    expect(useAppStore.getState().ownPix).toEqual(READY);
    expect(JSON.stringify(useAppStore.getState())).not.toContain(PIX.key);
  });

  it("maps missing and invalid reads to their statuses", async () => {
    readMyPixMock.mockResolvedValueOnce({ kind: "missing" });
    await refreshOwnPix();
    expect(useAppStore.getState().ownPix).toEqual({ kind: "missing" });

    readMyPixMock.mockResolvedValueOnce({ kind: "invalid" });
    await refreshOwnPix();
    expect(useAppStore.getState().ownPix).toEqual({ kind: "invalid" });
  });

  it("reports locked without a request while the key store has no account", async () => {
    useKeyStore.setState({ account: null });
    await refreshOwnPix();

    expect(readMyPixMock).not.toHaveBeenCalled();
    expect(useAppStore.getState().ownPix).toEqual({ kind: "locked" });
  });

  it("reports the read failure code and rethrows it", async () => {
    readMyPixMock.mockRejectedValueOnce(new LedgerError("unauthenticated"));
    await expect(refreshOwnPix()).rejects.toMatchObject({ code: "unauthenticated" });
    expect(useAppStore.getState().ownPix).toEqual({ kind: "error", code: "unauthenticated" });

    readMyPixMock.mockRejectedValueOnce(new Error("offline"));
    await expect(refreshOwnPix()).rejects.toThrow("offline");
    expect(useAppStore.getState().ownPix).toEqual({ kind: "error", code: "unknown" });
  });

  it("keeps the saved status when a read started before the save resolves later", async () => {
    const held = Promise.withResolvers<OwnPixOutcome>();
    readMyPixMock.mockReturnValueOnce(held.promise);
    const read = refreshOwnPix();

    await saveVaultProfilePix(ME_ID, PIX);
    held.resolve({ kind: "missing" });
    await read;

    expect(useAppStore.getState().ownPix).toEqual(READY);
  });
});

describe("saveVaultProfilePix", () => {
  it("refuses another user's save without a request", async () => {
    await expect(saveVaultProfilePix(PAYEE_ID, PIX)).rejects.toMatchObject({
      code: "unauthenticated",
    });
    expect(saveMyPixMock).not.toHaveBeenCalled();
  });

  it("refuses a save while the key store holds no account for the saving user", async () => {
    useKeyStore.setState({ account: null });
    await expect(saveVaultProfilePix(ME_ID, PIX)).rejects.toMatchObject({
      code: "account_locked",
    });
    expect(saveMyPixMock).not.toHaveBeenCalled();
  });

  it("throws and publishes nothing when the session changes during the write", async () => {
    saveMyPixMock.mockImplementationOnce(async (pix: PixVaultV1) => {
      authState.generation += 1;
      return { pix, ct: CT_B };
    });

    await expect(saveVaultProfilePix(ME_ID, PIX)).rejects.toMatchObject({
      code: "unauthenticated",
    });
    expect(publishGroupPixMock).not.toHaveBeenCalled();
    expect(useAppStore.getState().ownPix).toEqual({ kind: "loading" });
  });

  it("reports the saved key as ready and publishes its seal to each accepted group", async () => {
    useAppStore.setState({ groups: { [GROUP_ID]: snapshot(GROUP_ID) }, groupOrder: [GROUP_ID] });

    await saveVaultProfilePix(ME_ID, PIX);

    expect(useAppStore.getState().ownPix).toEqual(READY);
    expect(publishGroupPixMock).toHaveBeenCalledWith(GROUP_ID, { pix: PIX, ct: CT_B });
  });
});

describe("attachPixVaultSync", () => {
  it("reports locked when the key store holds another account", async () => {
    useKeyStore.setState({ account: await unlockedAccount(PAYEE_ID) });
    detach = attachPixVaultSync();

    await vi.waitFor(() => expect(useAppStore.getState().ownPix).toEqual({ kind: "locked" }));
    expect(readMyPixMock).not.toHaveBeenCalled();
  });

  it("reads the own key again when a bootstrap lands", async () => {
    detach = attachPixVaultSync();
    await vi.waitFor(() => expect(readMyPixMock).toHaveBeenCalledTimes(1));

    useAppStore.setState({ lastBootstrapAt: "2026-01-03T00:00:00Z" });
    await vi.waitFor(() => expect(readMyPixMock).toHaveBeenCalledTimes(2));
  });

  it("publishes to a group as soon as the own membership turns accepted", async () => {
    useAppStore.setState({
      groups: { [GROUP_ID]: snapshot(GROUP_ID, "invited") },
      groupOrder: [GROUP_ID],
    });
    detach = attachPixVaultSync();
    await vi.waitFor(() => expect(readMyPixMock).toHaveBeenCalledTimes(1));
    expect(publishGroupPixMock).not.toHaveBeenCalled();

    useAppStore.setState({ groups: { [GROUP_ID]: snapshot(GROUP_ID, "accepted") } });
    await vi.waitFor(() =>
      expect(publishGroupPixMock).toHaveBeenCalledWith(GROUP_ID, { pix: PIX, ct: CT_A }),
    );
  });

  it("reads the own key once the key store unlocks", async () => {
    useKeyStore.setState({ status: "needs_unlock", userId: null, account: null });
    detach = attachPixVaultSync();
    await vi.waitFor(() => expect(useAppStore.getState().ownPix).toEqual({ kind: "locked" }));

    const account = await unlockedAccount(ME_ID);
    useKeyStore.setState({ status: "ready", userId: ME_ID, account });
    await vi.waitFor(() => expect(useAppStore.getState().ownPix).toEqual(READY));
    expect(readMyPixMock).toHaveBeenCalledTimes(1);
  });

  it("reseals only the groups whose epoch moved", async () => {
    useAppStore.setState({
      groups: {
        [GROUP_ID]: snapshot(GROUP_ID),
        [OTHER_GROUP_ID]: snapshot(OTHER_GROUP_ID),
        [THIRD_GROUP_ID]: snapshot(THIRD_GROUP_ID),
      },
      groupOrder: [GROUP_ID, OTHER_GROUP_ID, THIRD_GROUP_ID],
    });
    useKeyStore.setState({
      groupEpochs: { [GROUP_ID]: 1, [OTHER_GROUP_ID]: 1, [THIRD_GROUP_ID]: 1 },
    });
    publishGroupPixMock.mockImplementation(
      async (groupId: string) => useKeyStore.getState().groupEpochs[groupId],
    );
    detach = attachPixVaultSync();
    await vi.waitFor(() => expect(publishGroupPixMock).toHaveBeenCalledTimes(3));

    useKeyStore.setState({
      groupEpochs: { [GROUP_ID]: 2, [OTHER_GROUP_ID]: 1, [THIRD_GROUP_ID]: 2 },
    });
    await vi.waitFor(() => expect(publishGroupPixMock).toHaveBeenCalledTimes(5));
    expect(publishGroupPixMock.mock.calls.slice(3).map(([groupId]) => groupId)).toEqual([
      GROUP_ID,
      THIRD_GROUP_ID,
    ]);
  });

  it("coalesces a burst of triggers into one follow-up read", async () => {
    const first = Promise.withResolvers<OwnPixOutcome>();
    readMyPixMock.mockReturnValueOnce(first.promise);
    detach = attachPixVaultSync();
    await vi.waitFor(() => expect(readMyPixMock).toHaveBeenCalledTimes(1));

    for (let day = 1; day <= 5; day += 1) {
      useAppStore.setState({ lastBootstrapAt: `2026-01-0${day}T00:00:00Z` });
    }
    first.resolve({ kind: "missing" });

    await vi.waitFor(() => expect(useAppStore.getState().ownPix).toEqual(READY));
    expect(readMyPixMock).toHaveBeenCalledTimes(2);
  });

  it("stops the group loop at the first refusal, re-reads the own key, and resumes", async () => {
    useAppStore.setState({
      groups: { [GROUP_ID]: snapshot(GROUP_ID), [OTHER_GROUP_ID]: snapshot(OTHER_GROUP_ID) },
      groupOrder: [GROUP_ID, OTHER_GROUP_ID],
    });
    publishGroupPixMock.mockRejectedValueOnce(new LedgerError("pix_changed"));
    detach = attachPixVaultSync();

    await vi.waitFor(() =>
      expect(publishGroupPixMock.mock.calls.map(([groupId]) => groupId)).toEqual([
        GROUP_ID,
        GROUP_ID,
        OTHER_GROUP_ID,
      ]),
    );
    expect(readMyPixMock).toHaveBeenCalledTimes(2);
  });

  it("republishes with the new ciphertext after an auth change", async () => {
    useAppStore.setState({ groups: { [GROUP_ID]: snapshot(GROUP_ID) }, groupOrder: [GROUP_ID] });
    detach = attachPixVaultSync();
    await vi.waitFor(() =>
      expect(publishGroupPixMock).toHaveBeenCalledWith(GROUP_ID, { pix: PIX, ct: CT_A }),
    );

    authState.generation += 1;
    readMyPixMock.mockResolvedValueOnce({ kind: "ready", pix: PIX, hint: HINT, ct: CT_B });
    useKeyStore.setState({ groupEpochs: { [GROUP_ID]: 1 } });

    await vi.waitFor(() =>
      expect(publishGroupPixMock).toHaveBeenLastCalledWith(GROUP_ID, { pix: PIX, ct: CT_B }),
    );
    expect(publishGroupPixMock).toHaveBeenCalledTimes(2);
  });

  it("waits out a locked group across triggers and retries on the backoff timer", async () => {
    vi.useFakeTimers();
    useAppStore.setState({
      groups: { [GROUP_ID]: snapshot(GROUP_ID), [OTHER_GROUP_ID]: snapshot(OTHER_GROUP_ID) },
      groupOrder: [GROUP_ID, OTHER_GROUP_ID],
    });
    useKeyStore.setState({ groupEpochs: { [GROUP_ID]: 1, [OTHER_GROUP_ID]: 1 } });
    publishGroupPixMock.mockRejectedValue(new LedgerError("group_locked"));
    detach = attachPixVaultSync();
    await vi.advanceTimersByTimeAsync(0);
    expect(publishGroupPixMock).toHaveBeenCalledTimes(2);

    for (let day = 1; day <= 5; day += 1) {
      useAppStore.setState({ lastBootstrapAt: `2026-01-0${day}T00:00:00Z` });
      useKeyStore.setState({ groupEpochs: { [GROUP_ID]: 1, [OTHER_GROUP_ID]: 1 } });
      await vi.advanceTimersByTimeAsync(10_000);
    }
    expect(publishGroupPixMock).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(10_000);
    expect(publishGroupPixMock).toHaveBeenCalledTimes(4);
  });

  it("publishes a locked group as soon as its epoch arrives", async () => {
    vi.useFakeTimers();
    useAppStore.setState({ groups: { [GROUP_ID]: snapshot(GROUP_ID) }, groupOrder: [GROUP_ID] });
    useKeyStore.setState({ groupEpochs: {} });
    publishGroupPixMock
      .mockRejectedValueOnce(new LedgerError("group_locked"))
      .mockResolvedValueOnce(3);
    detach = attachPixVaultSync();
    await vi.advanceTimersByTimeAsync(0);
    expect(publishGroupPixMock).toHaveBeenCalledTimes(1);

    useKeyStore.setState({ groupEpochs: { [GROUP_ID]: 3 } });
    await vi.advanceTimersByTimeAsync(0);
    expect(publishGroupPixMock).toHaveBeenCalledTimes(2);
    expect(publishGroupPixMock).toHaveBeenLastCalledWith(GROUP_ID, { pix: PIX, ct: CT_A });
  });

  it("does not log expected locked refusals as failures", async () => {
    vi.useFakeTimers();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    useAppStore.setState({ groups: { [GROUP_ID]: snapshot(GROUP_ID) }, groupOrder: [GROUP_ID] });
    useKeyStore.setState({ groupEpochs: { [GROUP_ID]: 1 } });
    publishGroupPixMock
      .mockRejectedValueOnce(new LedgerError("group_locked"))
      .mockRejectedValueOnce(new LedgerError("keys_rate_limited"));
    detach = attachPixVaultSync();
    await vi.advanceTimersByTimeAsync(0);
    expect(errorSpy).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(60_000);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy.mock.calls[0]?.[1]).toMatchObject({ code: "keys_rate_limited" });
  });

  it("backs off a rate-limited group across the rate limit window", async () => {
    vi.useFakeTimers();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    useAppStore.setState({ groups: { [GROUP_ID]: snapshot(GROUP_ID) }, groupOrder: [GROUP_ID] });
    useKeyStore.setState({ groupEpochs: { [GROUP_ID]: 1 } });
    publishGroupPixMock.mockRejectedValue(new LedgerError("keys_rate_limited"));
    detach = attachPixVaultSync();
    await vi.advanceTimersByTimeAsync(0);
    expect(publishGroupPixMock).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalledTimes(1);

    for (let i = 0; i < 5; i += 1) {
      useAppStore.setState({ lastBootstrapAt: `2026-01-0${i + 1}T00:00:00Z` });
      useKeyStore.setState({ groupEpochs: { [GROUP_ID]: 1 } });
      await vi.advanceTimersByTimeAsync(10_000);
    }
    expect(publishGroupPixMock).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(10_000);
    expect(publishGroupPixMock).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(119_000);
    expect(publishGroupPixMock).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(publishGroupPixMock).toHaveBeenCalledTimes(3);
    expect(errorSpy).toHaveBeenCalledTimes(3);
  });

  it("keeps a group's backoff across a re-attach", async () => {
    vi.useFakeTimers();
    useAppStore.setState({ groups: { [GROUP_ID]: snapshot(GROUP_ID) }, groupOrder: [GROUP_ID] });
    useKeyStore.setState({ groupEpochs: { [GROUP_ID]: 1 } });
    publishGroupPixMock.mockRejectedValue(new LedgerError("group_locked"));
    detach = attachPixVaultSync();
    await vi.advanceTimersByTimeAsync(0);
    expect(publishGroupPixMock).toHaveBeenCalledTimes(1);

    detach?.();
    detach = undefined;
    detach = attachPixVaultSync();
    await vi.advanceTimersByTimeAsync(0);
    expect(publishGroupPixMock).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(publishGroupPixMock).toHaveBeenCalledTimes(2);
  });
});
