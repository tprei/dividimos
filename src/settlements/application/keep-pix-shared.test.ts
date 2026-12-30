import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateSymmetricKeyBytes, importAeadKey } from "@/keys/infrastructure/encryption";
import type { UnlockedAccount } from "@/keys/infrastructure/key-storage";
import { pixHint } from "@/settlements/infrastructure/pix-key-format";
import type { GroupPixCiphertext, PixVaultV1 } from "../domain/pix-key";
import { useAppStore } from "@/store/app-store";
import { useKeyStore } from "@/keys/application/keys-store";
import type { GroupSnapshot, GroupMember } from "@/groups/domain/group";
import type { Me } from "@/people/domain/person";
import type { OwnPixOutcome, OwnPixSeal } from "./pix-keys";
import { RequestError } from "@/shared/kernel/request-error";
import { attachPixVaultSync, loadOwnPix, refreshOwnPix, saveVaultProfilePix } from "./keep-pix-shared";
import { startNewSession } from "@/shared/backend/session";

const { readMyPixMock, readCopiesMock, saveMyPixMock, publishGroupPixMock } = vi.hoisted(() => ({
  readMyPixMock: vi.fn(),
  readCopiesMock: vi.fn(),
  saveMyPixMock: vi.fn(),
  publishGroupPixMock: vi.fn(),
}));

vi.mock("@/keys/application/load-group-keys", () => ({
  currentEpochKey: vi.fn(),
}));
vi.mock("@/keys/application/epoch-keys", () => ({
  epochKey: vi.fn(),
}));
vi.mock("@/keys/application/rotate-group-key", () => ({
  withCurrentEpoch: vi.fn(),
}));
vi.mock("./pix-keys", () => ({
  saveMyPix: saveMyPixMock,
  publishGroupPix: (groupId: string, own: OwnPixSeal, held?: GroupPixCiphertext) =>
    held === undefined ? publishGroupPixMock(groupId, own) : publishGroupPixMock(groupId, own, held),
  loadMyPix: readMyPixMock,
  loadMyPixCopies: readCopiesMock,
}));

const ME_ID = "11111111-1111-4111-8111-111111111111";
const PAYEE_ID = "22222222-2222-4222-8222-222222222222";
const GROUP_ID = "33333333-3333-4333-8333-333333333333";
const OTHER_GROUP_ID = "44444444-4444-4444-8444-444444444444";
const THIRD_GROUP_ID = "55555555-5555-4555-8555-555555555555";
const PIX: PixVaultV1 = { v: 1, type: "random", key: "0f1e2d3c-4b5a-6978-8976-a5b4c3d2e1f0" };
const NEW_PIX: PixVaultV1 = { v: 1, type: "email", key: "nova@exemplo.com" };
const HINT = pixHint(PIX);
const READY = { kind: "ready", type: "random", hint: HINT } as const;
const CT_A = new Uint8Array([1]);
const CT_B = new Uint8Array([2]);
const CT_C = new Uint8Array([3]);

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

/** The vault after the account keys changed: it cannot be opened until a key is saved again. */
function vaultSealedUnderReplacedKeys(ct: Uint8Array) {
  const vault: { stored: OwnPixOutcome } = { stored: { kind: "invalid", ct } };
  readMyPixMock.mockImplementation(async () => vault.stored);
  saveMyPixMock.mockImplementation(async (pix: PixVaultV1) => {
    const seal = { pix, ct: pix === PIX ? CT_B : CT_C };
    vault.stored = { kind: "ready", hint: pixHint(pix), ...seal };
    return seal;
  });
  return vault;
}

function acceptedIn(...groupIds: string[]): void {
  useAppStore.setState({ groups: Object.fromEntries(groupIds.map((id) => [id, snapshot(id)])), groupOrder: groupIds });
}

let detach: (() => void) | undefined;

beforeEach(async () => {
  vi.resetAllMocks();
  startNewSession();
  readMyPixMock.mockResolvedValue({ kind: "ready", pix: PIX, hint: HINT, ct: CT_A });
  readCopiesMock.mockResolvedValue(new Map());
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

describe("loadOwnPix", () => {
  it("maps a ready read to the own status without keeping the key", async () => {
    await loadOwnPix();

    expect(useAppStore.getState().ownPix).toEqual(READY);
    expect(JSON.stringify(useAppStore.getState())).not.toContain(PIX.key);
  });

  it("maps missing and invalid reads to their statuses", async () => {
    readMyPixMock.mockResolvedValueOnce({ kind: "missing" });
    await loadOwnPix();
    expect(useAppStore.getState().ownPix).toEqual({ kind: "missing" });

    readMyPixMock.mockResolvedValueOnce({ kind: "invalid" });
    await loadOwnPix();
    expect(useAppStore.getState().ownPix).toEqual({ kind: "invalid" });
  });

  it("seals the key again when new account keys cannot open the copy this session read", async () => {
    await loadOwnPix();

    vaultSealedUnderReplacedKeys(CT_A);
    await loadOwnPix();

    expect(saveMyPixMock).toHaveBeenCalledExactlyOnceWith(PIX, CT_A);
    expect(useAppStore.getState().ownPix).toEqual(READY);
  });

  it("keeps a key another tab saved while the previous one was being sealed again", async () => {
    await loadOwnPix();
    const vault = vaultSealedUnderReplacedKeys(CT_A);
    saveMyPixMock.mockImplementationOnce(async () => {
      vault.stored = { kind: "ready", pix: NEW_PIX, hint: pixHint(NEW_PIX), ct: CT_C };
      throw new RequestError("pix_changed");
    });
    await loadOwnPix();

    expect(saveMyPixMock).toHaveBeenCalledExactlyOnceWith(PIX, CT_A);
    expect(useAppStore.getState().ownPix).toEqual({ kind: "ready", type: "email", hint: "n**a@exemplo.com" });
  });

  it("seals the key once when two reads find it unreadable together", async () => {
    await loadOwnPix();

    vaultSealedUnderReplacedKeys(CT_A);
    await Promise.all([loadOwnPix(), loadOwnPix()]);

    expect(saveMyPixMock).toHaveBeenCalledExactlyOnceWith(PIX, CT_A);
    expect(useAppStore.getState().ownPix).toEqual(READY);
  });

  it("remembers the key it opened even when a newer read fails", async () => {
    const first = Promise.withResolvers<OwnPixOutcome>();
    readMyPixMock.mockReturnValueOnce(first.promise).mockRejectedValueOnce(new RequestError("network"));
    const opened = loadOwnPix();
    await expect(loadOwnPix()).rejects.toMatchObject({ code: "network" });
    first.resolve({ kind: "ready", pix: PIX, hint: HINT, ct: CT_A });
    await opened;

    vaultSealedUnderReplacedKeys(CT_A);
    await loadOwnPix();

    expect(saveMyPixMock).toHaveBeenCalledExactlyOnceWith(PIX, CT_A);
    expect(useAppStore.getState().ownPix).toEqual(READY);
  });

  it("leaves an unreadable copy alone when it is not the one this session read", async () => {
    await loadOwnPix();

    vaultSealedUnderReplacedKeys(CT_B);
    await loadOwnPix();

    expect(saveMyPixMock).not.toHaveBeenCalled();
    expect(useAppStore.getState().ownPix).toEqual({ kind: "invalid" });
  });

  it("never seals a key read in another session", async () => {
    await loadOwnPix();
    startNewSession();

    vaultSealedUnderReplacedKeys(CT_A);
    await loadOwnPix();

    expect(saveMyPixMock).not.toHaveBeenCalled();
    expect(useAppStore.getState().ownPix).toEqual({ kind: "invalid" });
  });

  it("never seals a key for the account of another user", async () => {
    await loadOwnPix();
    const payee = await unlockedAccount(PAYEE_ID);
    vaultSealedUnderReplacedKeys(CT_A);
    readMyPixMock.mockImplementationOnce(async () => {
      useKeyStore.setState({ userId: PAYEE_ID, account: payee });
      return { kind: "invalid", ct: CT_A };
    });

    await loadOwnPix();

    expect(saveMyPixMock).not.toHaveBeenCalled();
  });

  it("reports a failed reseal and seals the key on the next read", async () => {
    await loadOwnPix();

    vaultSealedUnderReplacedKeys(CT_A);
    saveMyPixMock.mockRejectedValueOnce(new RequestError("network"));
    await expect(loadOwnPix()).rejects.toMatchObject({ code: "network" });
    expect(useAppStore.getState().ownPix).toEqual({ kind: "error", code: "network" });

    await loadOwnPix();
    expect(useAppStore.getState().ownPix).toEqual(READY);
  });

  it("reports locked without a request while the key store has no account", async () => {
    useKeyStore.setState({ account: null });
    await loadOwnPix();

    expect(readMyPixMock).not.toHaveBeenCalled();
    expect(useAppStore.getState().ownPix).toEqual({ kind: "locked" });
  });

  it("reports the read failure code and rethrows it", async () => {
    readMyPixMock.mockRejectedValueOnce(new RequestError("unauthenticated"));
    await expect(loadOwnPix()).rejects.toMatchObject({ code: "unauthenticated" });
    expect(useAppStore.getState().ownPix).toEqual({ kind: "error", code: "unauthenticated" });

    readMyPixMock.mockRejectedValueOnce(new Error("offline"));
    await expect(loadOwnPix()).rejects.toThrow("offline");
    expect(useAppStore.getState().ownPix).toEqual({ kind: "error", code: "unknown" });
  });

  it("keeps the saved status when a read started before the save resolves later", async () => {
    const held = Promise.withResolvers<OwnPixOutcome>();
    readMyPixMock.mockReturnValueOnce(held.promise);
    const read = loadOwnPix();

    await saveVaultProfilePix(ME_ID, PIX);
    held.resolve({ kind: "missing" });
    await read;

    expect(useAppStore.getState().ownPix).toEqual(READY);
  });
});

describe("saveVaultProfilePix", () => {
  it("wins over the previous key when a read finds that one unreadable during the save", async () => {
    await loadOwnPix();
    const vault = vaultSealedUnderReplacedKeys(CT_A);
    const put = Promise.withResolvers<void>();
    saveMyPixMock.mockImplementationOnce(async (pix: PixVaultV1) => {
      await put.promise;
      vault.stored = { kind: "ready", pix, hint: pixHint(pix), ct: CT_C };
      return { pix, ct: CT_C };
    });

    const save = saveVaultProfilePix(ME_ID, NEW_PIX);
    await vi.waitFor(() => expect(saveMyPixMock).toHaveBeenCalledTimes(1));
    const reload = loadOwnPix();
    await vi.waitFor(() => expect(readMyPixMock).toHaveBeenCalledTimes(2));
    put.resolve();
    await Promise.all([save, reload]);

    expect(saveMyPixMock.mock.calls).toEqual([[NEW_PIX, CT_A]]);
    expect(useAppStore.getState().ownPix).toEqual({ kind: "ready", type: "email", hint: "n**a@exemplo.com" });
  });

  it("stays the key to seal again when an older read answers after it", async () => {
    const older = Promise.withResolvers<OwnPixOutcome>();
    readMyPixMock.mockReturnValueOnce(older.promise);
    const reload = loadOwnPix();
    await saveVaultProfilePix(ME_ID, NEW_PIX);
    older.resolve({ kind: "ready", pix: PIX, hint: HINT, ct: CT_A });
    await reload;

    vaultSealedUnderReplacedKeys(CT_B);
    await loadOwnPix();

    expect(saveMyPixMock).toHaveBeenLastCalledWith(NEW_PIX, CT_B);
    expect(useAppStore.getState().ownPix).toEqual({ kind: "ready", type: "email", hint: "n**a@exemplo.com" });
  });

  it("wins over the previous key even when its own answer was lost", async () => {
    await loadOwnPix();
    const vault = vaultSealedUnderReplacedKeys(CT_A);
    const put = Promise.withResolvers<void>();
    saveMyPixMock.mockImplementationOnce(async (pix: PixVaultV1) => {
      await put.promise;
      vault.stored = { kind: "ready", pix, hint: pixHint(pix), ct: CT_C };
      throw new RequestError("network");
    });

    const save = saveVaultProfilePix(ME_ID, NEW_PIX);
    await vi.waitFor(() => expect(saveMyPixMock).toHaveBeenCalledTimes(1));
    const reload = loadOwnPix();
    await vi.waitFor(() => expect(readMyPixMock).toHaveBeenCalledTimes(2));
    put.resolve();
    await expect(save).rejects.toMatchObject({ code: "network" });
    await reload;

    expect(saveMyPixMock.mock.calls).toEqual([[NEW_PIX, CT_A]]);
    expect(useAppStore.getState().ownPix).toEqual({ kind: "ready", type: "email", hint: "n**a@exemplo.com" });
  });

  it("lands after a reseal of the previous key already on its way", async () => {
    await loadOwnPix();
    vaultSealedUnderReplacedKeys(CT_A);
    const reseal = Promise.withResolvers<void>();
    saveMyPixMock.mockImplementationOnce(async (pix: PixVaultV1) => {
      await reseal.promise;
      return { pix, ct: CT_B };
    });

    const reload = loadOwnPix();
    await vi.waitFor(() => expect(saveMyPixMock).toHaveBeenCalledTimes(1));
    const save = saveVaultProfilePix(ME_ID, NEW_PIX);
    await Promise.resolve();
    expect(saveMyPixMock.mock.calls).toEqual([[PIX, CT_A]]);

    reseal.resolve();
    await Promise.all([reload, save]);

    expect(saveMyPixMock.mock.calls).toEqual([
      [PIX, CT_A],
      [NEW_PIX, CT_B],
    ]);
    expect(useAppStore.getState().ownPix).toEqual({ kind: "ready", type: "email", hint: "n**a@exemplo.com" });
  });

  it("does not wait for a save left hanging by another session", async () => {
    saveMyPixMock.mockReturnValueOnce(new Promise(() => {}));
    void saveVaultProfilePix(ME_ID, PIX);
    await vi.waitFor(() => expect(saveMyPixMock).toHaveBeenCalledTimes(1));
    startNewSession();

    await saveVaultProfilePix(ME_ID, NEW_PIX);

    expect(saveMyPixMock).toHaveBeenLastCalledWith(NEW_PIX, CT_A);
  });

  it("names the copy the last read found, without reading again", async () => {
    readMyPixMock.mockResolvedValueOnce({ kind: "missing" });
    await loadOwnPix();
    await saveVaultProfilePix(ME_ID, PIX);
    await saveVaultProfilePix(ME_ID, NEW_PIX);

    expect(saveMyPixMock.mock.calls).toEqual([
      [PIX, null],
      [NEW_PIX, CT_B],
    ]);
    expect(readMyPixMock).toHaveBeenCalledTimes(1);
  });

  it.each<[string, OwnPixOutcome, Uint8Array | null]>([
    ["a key saved on another device", { kind: "ready", pix: PIX, hint: HINT, ct: CT_C }, CT_C],
    ["a copy that cannot be opened", { kind: "invalid", ct: CT_C }, CT_C],
    ["no key at all", { kind: "missing" }, null],
  ])("replaces what the server holds by now: %s", async (_what, stored, replaced) => {
    await loadOwnPix();
    readMyPixMock.mockResolvedValue(stored);
    saveMyPixMock.mockRejectedValueOnce(new RequestError("pix_changed"));

    await saveVaultProfilePix(ME_ID, NEW_PIX);

    expect(saveMyPixMock.mock.calls).toEqual([
      [NEW_PIX, CT_A],
      [NEW_PIX, replaced],
    ]);
    expect(useAppStore.getState().ownPix).toEqual({ kind: "ready", type: "email", hint: "n**a@exemplo.com" });
  });

  it("does not save again when the first try failed for another reason", async () => {
    await loadOwnPix();
    saveMyPixMock.mockRejectedValueOnce(new RequestError("network"));

    await expect(saveVaultProfilePix(ME_ID, NEW_PIX)).rejects.toMatchObject({ code: "network" });
    expect(saveMyPixMock).toHaveBeenCalledTimes(1);
  });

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
      startNewSession();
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

  it("sends the new key to every group at once, without asking for the copies the save dropped", async () => {
    acceptedIn(GROUP_ID, OTHER_GROUP_ID, THIRD_GROUP_ID);
    const answers = Promise.withResolvers<number>();
    publishGroupPixMock.mockReturnValue(answers.promise);

    const save = saveVaultProfilePix(ME_ID, PIX);
    await vi.waitFor(() => expect(publishGroupPixMock).toHaveBeenCalledTimes(3));
    answers.resolve(1);
    await save;

    expect(readCopiesMock).not.toHaveBeenCalled();
  });

  it("sends the new key right away to a group that failed to take the previous one meanwhile", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    acceptedIn(GROUP_ID);
    const previous = Promise.withResolvers<number>();
    publishGroupPixMock.mockReturnValueOnce(previous.promise);
    detach = attachPixVaultSync();
    await vi.waitFor(() => expect(publishGroupPixMock).toHaveBeenCalledTimes(1));

    const save = saveVaultProfilePix(ME_ID, NEW_PIX);
    await vi.waitFor(() => expect(useAppStore.getState().ownPix).toMatchObject({ type: "email" }));
    previous.reject(new RequestError("network"));
    await save;

    expect(publishGroupPixMock).toHaveBeenLastCalledWith(GROUP_ID, { pix: NEW_PIX, ct: CT_B });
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
    await vi.waitFor(() => expect(publishGroupPixMock).toHaveBeenCalledWith(GROUP_ID, { pix: PIX, ct: CT_A }));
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

  it("keeps the key and shares it again when the account keys are replaced while it runs", async () => {
    useAppStore.setState({ groups: { [GROUP_ID]: snapshot(GROUP_ID) }, groupOrder: [GROUP_ID] });
    detach = attachPixVaultSync();
    await vi.waitFor(() => expect(publishGroupPixMock).toHaveBeenCalledWith(GROUP_ID, { pix: PIX, ct: CT_A }));

    vaultSealedUnderReplacedKeys(CT_A);
    useKeyStore.setState({ status: "unknown", account: null });
    useAppStore.setState({ lastBootstrapAt: "2026-01-03T00:00:00Z" });
    await vi.waitFor(() => expect(useAppStore.getState().ownPix).toEqual({ kind: "locked" }));
    const successor = { ...(await unlockedAccount(ME_ID)), generation: 2 };
    useKeyStore.setState({ status: "ready", account: successor });

    await vi.waitFor(() => expect(publishGroupPixMock).toHaveBeenLastCalledWith(GROUP_ID, { pix: PIX, ct: CT_B }));
    expect(saveMyPixMock).toHaveBeenCalledExactlyOnceWith(PIX, CT_A);
    expect(useAppStore.getState().ownPix).toEqual(READY);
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
    publishGroupPixMock.mockImplementation(async (groupId: string) => useKeyStore.getState().groupEpochs[groupId]);
    detach = attachPixVaultSync();
    await vi.waitFor(() => expect(publishGroupPixMock).toHaveBeenCalledTimes(3));

    useKeyStore.setState({
      groupEpochs: { [GROUP_ID]: 2, [OTHER_GROUP_ID]: 1, [THIRD_GROUP_ID]: 2 },
    });
    await vi.waitFor(() => expect(publishGroupPixMock).toHaveBeenCalledTimes(5));
    expect(publishGroupPixMock.mock.calls.slice(3).map(([groupId]) => groupId)).toEqual([GROUP_ID, THIRD_GROUP_ID]);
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

  it("reads the own key again when a group refuses it as replaced, and shares the one it finds", async () => {
    acceptedIn(GROUP_ID, OTHER_GROUP_ID);
    publishGroupPixMock.mockRejectedValueOnce(new RequestError("pix_changed"));
    readMyPixMock
      .mockResolvedValueOnce({ kind: "ready", pix: PIX, hint: HINT, ct: CT_A })
      .mockResolvedValueOnce({ kind: "ready", pix: NEW_PIX, hint: pixHint(NEW_PIX), ct: CT_B });
    detach = attachPixVaultSync();

    await vi.waitFor(() => expect(publishGroupPixMock).toHaveBeenCalledTimes(4));
    const replacement = { pix: NEW_PIX, ct: CT_B };
    expect(publishGroupPixMock.mock.calls.slice(2)).toEqual([
      [GROUP_ID, replacement],
      [OTHER_GROUP_ID, replacement],
    ]);
    expect(readMyPixMock).toHaveBeenCalledTimes(2);
  });

  it("asks once which copies the groups hold and compares each group's own", async () => {
    acceptedIn(GROUP_ID, OTHER_GROUP_ID);
    useKeyStore.setState({ groupEpochs: { [GROUP_ID]: 1, [OTHER_GROUP_ID]: 1 } });
    const held = { epoch: 1, ct: "\\xaa" };
    readCopiesMock.mockResolvedValue(new Map([[OTHER_GROUP_ID, held]]));
    detach = attachPixVaultSync();

    const own = { pix: PIX, ct: CT_A };
    await vi.waitFor(() =>
      expect(publishGroupPixMock.mock.calls).toEqual([
        [GROUP_ID, own],
        [OTHER_GROUP_ID, own, held],
      ]),
    );
    publishGroupPixMock.mockResolvedValue(2);
    useKeyStore.setState({ groupEpochs: { [GROUP_ID]: 2, [OTHER_GROUP_ID]: 2 } });
    await vi.waitFor(() => expect(publishGroupPixMock).toHaveBeenCalledTimes(4));

    expect(readCopiesMock).toHaveBeenCalledTimes(1);
  });

  it("sends a single group its copy without asking what it holds", async () => {
    acceptedIn(GROUP_ID);
    detach = attachPixVaultSync();

    await vi.waitFor(() => expect(publishGroupPixMock).toHaveBeenCalledTimes(1));
    expect(readCopiesMock).not.toHaveBeenCalled();
  });

  it("sends every group a copy when it cannot learn what they hold", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    acceptedIn(GROUP_ID, OTHER_GROUP_ID);
    readCopiesMock.mockRejectedValue(new RequestError("unknown"));
    detach = attachPixVaultSync();

    const own = { pix: PIX, ct: CT_A };
    await vi.waitFor(() =>
      expect(publishGroupPixMock.mock.calls).toEqual([
        [GROUP_ID, own],
        [OTHER_GROUP_ID, own],
      ]),
    );
  });

  it("republishes with the new ciphertext after an auth change", async () => {
    useAppStore.setState({ groups: { [GROUP_ID]: snapshot(GROUP_ID) }, groupOrder: [GROUP_ID] });
    detach = attachPixVaultSync();
    await vi.waitFor(() => expect(publishGroupPixMock).toHaveBeenCalledWith(GROUP_ID, { pix: PIX, ct: CT_A }));

    startNewSession();
    readMyPixMock.mockResolvedValueOnce({ kind: "ready", pix: PIX, hint: HINT, ct: CT_B });
    useKeyStore.setState({ groupEpochs: { [GROUP_ID]: 1 } });

    await vi.waitFor(() => expect(publishGroupPixMock).toHaveBeenLastCalledWith(GROUP_ID, { pix: PIX, ct: CT_B }));
    expect(publishGroupPixMock).toHaveBeenCalledTimes(2);
  });

  it("waits out a locked group across triggers and retries on the backoff timer", async () => {
    vi.useFakeTimers();
    useAppStore.setState({
      groups: { [GROUP_ID]: snapshot(GROUP_ID), [OTHER_GROUP_ID]: snapshot(OTHER_GROUP_ID) },
      groupOrder: [GROUP_ID, OTHER_GROUP_ID],
    });
    useKeyStore.setState({ groupEpochs: { [GROUP_ID]: 1, [OTHER_GROUP_ID]: 1 } });
    publishGroupPixMock.mockRejectedValue(new RequestError("group_locked"));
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
    publishGroupPixMock.mockRejectedValueOnce(new RequestError("group_locked")).mockResolvedValueOnce(3);
    detach = attachPixVaultSync();
    await vi.advanceTimersByTimeAsync(0);
    expect(publishGroupPixMock).toHaveBeenCalledTimes(1);

    useKeyStore.setState({ groupEpochs: { [GROUP_ID]: 3 } });
    await vi.advanceTimersByTimeAsync(0);
    expect(publishGroupPixMock).toHaveBeenCalledTimes(2);
    expect(publishGroupPixMock).toHaveBeenLastCalledWith(GROUP_ID, { pix: PIX, ct: CT_A });
  });

  it("publishes a locked group as soon as its key opens, without waiting for the backoff", async () => {
    vi.useFakeTimers();
    useAppStore.setState({ groups: { [GROUP_ID]: snapshot(GROUP_ID) }, groupOrder: [GROUP_ID] });
    useKeyStore.setState({ groupEpochs: { [GROUP_ID]: 2 } });
    publishGroupPixMock.mockRejectedValueOnce(new RequestError("group_locked")).mockResolvedValueOnce(2);
    detach = attachPixVaultSync();
    await vi.advanceTimersByTimeAsync(0);
    expect(publishGroupPixMock).toHaveBeenCalledTimes(1);

    useKeyStore.getState().countOpenedEpoch();
    await vi.advanceTimersByTimeAsync(0);
    expect(publishGroupPixMock).toHaveBeenCalledTimes(2);

    useKeyStore.getState().countOpenedEpoch();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(publishGroupPixMock).toHaveBeenCalledTimes(2);
  });

  it("tries a locked group again when its key opened while the refused attempt ran", async () => {
    vi.useFakeTimers();
    useAppStore.setState({ groups: { [GROUP_ID]: snapshot(GROUP_ID) }, groupOrder: [GROUP_ID] });
    useKeyStore.setState({ groupEpochs: { [GROUP_ID]: 2 } });
    const attempt = Promise.withResolvers<number>();
    publishGroupPixMock.mockReturnValueOnce(attempt.promise).mockResolvedValueOnce(2);
    detach = attachPixVaultSync();
    await vi.advanceTimersByTimeAsync(0);

    useKeyStore.getState().countOpenedEpoch();
    attempt.reject(new RequestError("group_locked"));
    await vi.advanceTimersByTimeAsync(0);
    expect(publishGroupPixMock).toHaveBeenCalledTimes(2);
  });

  it("does not read the Pix key again for every opened group key when there is none to share", async () => {
    vi.useFakeTimers();
    readMyPixMock.mockResolvedValue({ kind: "missing" });
    detach = attachPixVaultSync();
    await vi.advanceTimersByTimeAsync(0);
    expect(readMyPixMock).toHaveBeenCalledTimes(1);

    useKeyStore.getState().countOpenedEpoch();
    await vi.advanceTimersByTimeAsync(0);
    useKeyStore.getState().countOpenedEpoch();
    await vi.advanceTimersByTimeAsync(0);

    expect(readMyPixMock).toHaveBeenCalledTimes(1);
  });

  it("stops retrying a group while the own key cannot be read", async () => {
    vi.useFakeTimers();
    useAppStore.setState({ groups: { [GROUP_ID]: snapshot(GROUP_ID) }, groupOrder: [GROUP_ID] });
    publishGroupPixMock.mockRejectedValue(new RequestError("group_locked"));
    detach = attachPixVaultSync();
    await vi.advanceTimersByTimeAsync(0);

    readMyPixMock.mockResolvedValue({ kind: "missing" });
    await loadOwnPix();
    await vi.advanceTimersByTimeAsync(61_000);

    expect(readMyPixMock.mock.calls.length).toBeLessThanOrEqual(3);
  });

  it("waits the shortest delay when a group refuses for a new reason", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});
    useAppStore.setState({ groups: { [GROUP_ID]: snapshot(GROUP_ID) }, groupOrder: [GROUP_ID] });
    publishGroupPixMock
      .mockRejectedValueOnce(new RequestError("group_locked"))
      .mockRejectedValueOnce(new RequestError("network"));
    detach = attachPixVaultSync();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(publishGroupPixMock).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(publishGroupPixMock).toHaveBeenCalledTimes(3);
  });

  it("shares a key sealed again by a refresh with the groups", async () => {
    useAppStore.setState({ groups: { [GROUP_ID]: snapshot(GROUP_ID) }, groupOrder: [GROUP_ID] });
    detach = attachPixVaultSync();
    await vi.waitFor(() => expect(publishGroupPixMock).toHaveBeenCalledTimes(1));

    vaultSealedUnderReplacedKeys(CT_A);
    await refreshOwnPix();

    await vi.waitFor(() => expect(publishGroupPixMock).toHaveBeenLastCalledWith(GROUP_ID, { pix: PIX, ct: CT_B }));
  });

  it("reads and shares the key again when a refresh fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    useAppStore.setState({ groups: { [GROUP_ID]: snapshot(GROUP_ID) }, groupOrder: [GROUP_ID] });
    detach = attachPixVaultSync();
    await vi.waitFor(() => expect(publishGroupPixMock).toHaveBeenCalledTimes(1));

    vaultSealedUnderReplacedKeys(CT_A);
    readMyPixMock.mockRejectedValueOnce(new RequestError("network"));
    await expect(refreshOwnPix()).rejects.toMatchObject({ code: "network" });

    await vi.waitFor(() => expect(publishGroupPixMock).toHaveBeenLastCalledWith(GROUP_ID, { pix: PIX, ct: CT_B }));
    expect(useAppStore.getState().ownPix).toEqual(READY);
  });

  it("does not log expected locked refusals as failures", async () => {
    vi.useFakeTimers();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    useAppStore.setState({ groups: { [GROUP_ID]: snapshot(GROUP_ID) }, groupOrder: [GROUP_ID] });
    useKeyStore.setState({ groupEpochs: { [GROUP_ID]: 1 } });
    publishGroupPixMock
      .mockRejectedValueOnce(new RequestError("group_locked"))
      .mockRejectedValueOnce(new RequestError("keys_rate_limited"));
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
    publishGroupPixMock.mockRejectedValue(new RequestError("keys_rate_limited"));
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
    publishGroupPixMock.mockRejectedValue(new RequestError("group_locked"));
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
