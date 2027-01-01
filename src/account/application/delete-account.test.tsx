import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AccountDeletionOutcomeUnknownError,
  AccountLocalWipeError,
  deleteAccount,
  previewAccountDeletion,
} from "./delete-account";
import { decodeSealedLedgerBootstrap } from "@/groups/infrastructure/group-metadata-wire";
import { currentSession, startNewSession, type Session } from "@/shared/backend/session";
import { signedInUser } from "@/test/store-fixtures";

const ACCOUNT_A = "0a000000-0000-4000-8000-00000000000a";
const ACCOUNT_B = "0b000000-0000-4000-8000-00000000000b";
const fetchMock = vi.fn();
const sessionUserId = vi.fn<() => Promise<string | null>>();

const rpcMock = vi.fn<(name: string, args: unknown, decode: unknown) => unknown>();

vi.mock("@/shared/backend/rpc", () => ({
  rpc: async (name: string, args: unknown, decode: unknown): Promise<unknown> => rpcMock(name, args, decode),
}));

const requestKeyringSyncMock = vi.fn<() => Promise<void>>();
const ensureAccountKeysMock = vi.fn<(userId: string) => Promise<void>>();
const withdrawWebPushPreviewMock = vi.fn<(userId: string) => Promise<void>>();

vi.mock("@/keys/application/unlock-account", () => ({
  unlockAccountKeys: (userId: string) => ensureAccountKeysMock(userId),
}));
vi.mock("@/keys/application/load-group-keys", () => ({
  requestGroupKeys: () => requestKeyringSyncMock(),
}));
vi.mock("@/keys/application/push-preview-keys", () => ({
  withdrawWebPushPreview: (userId: string) => withdrawWebPushPreviewMock(userId),
}));

const completeMock =
  vi.fn<(userId: string, session: Session, onConfirmed?: (session: Session) => void) => Promise<unknown[]>>();

vi.mock("./sign-in-listener", () => ({
  currentSessionUserId: () => sessionUserId(),
  completeAccountDeletionSignOut: (userId: string, session: Session, onConfirmed?: (session: Session) => void) =>
    completeMock(userId, session, onConfirmed),
}));

const removeAccountDraft = vi.fn();
const removeConfirmationPreferences = vi.fn();
const removeOnboardingTour = vi.fn();
const removeChosenBank = vi.fn();
const removeNativePushConsent = vi.fn();
const revokeAiConsent = vi.fn();
const wipeKeystore = vi.fn<(userId: string) => Promise<void>>();

vi.mock("@/expenses/application/draft-owner", () => ({
  removeAccountDraft: (...args: unknown[]) => removeAccountDraft(...(args as [string])),
}));
vi.mock("@/expenses/infrastructure/confirmation-preferences", () => ({
  removeConfirmationPreferences: (...args: unknown[]) => removeConfirmationPreferences(...(args as [string])),
}));
vi.mock("@/account/infrastructure/onboarding-tour-storage", () => ({
  removeOnboardingTour: (...args: unknown[]) => removeOnboardingTour(...(args as [string])),
}));
vi.mock("@/settlements/infrastructure/chosen-bank", () => ({
  removeChosenBank: (...args: unknown[]) => removeChosenBank(...(args as [string])),
}));
vi.mock("@/notifications/infrastructure/push-consent", () => ({
  removeNativePushConsent: (...args: unknown[]) => removeNativePushConsent(...(args as [string])),
}));
vi.mock("@/expenses/infrastructure/ai-consent", () => ({
  revokeAiConsent: (...args: unknown[]) => revokeAiConsent(...(args as [string])),
}));

vi.mock("@/keys/infrastructure/key-database", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  wipeKeystore: (userId: string) => wipeKeystore(userId),
}));

const appleAvailable = vi.fn(() => false);
const reauthorizeApple = vi.fn();
vi.mock("@/account/infrastructure/native-sign-in", () => ({
  isAppleSignInAvailable: () => appleAvailable(),
  reauthorizeApple: () => reauthorizeApple(),
}));

const registerAppleCredential = vi.fn<(code: string) => Promise<void>>();
vi.mock("./store-apple-credential", () => ({
  registerAppleCredential: (code: string) => registerAppleCredential(code),
}));

function appleRefusalBody() {
  return {
    ok: false,
    status: 409,
    json: async () => ({ ok: false, code: "apple_reauthorization_required" }),
  } as Response;
}

function successBody(userId: string) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ ok: true, userId }),
  } as Response;
}

function bootstrapWire(userId: string) {
  return {
    me: signedInUser({
      id: userId,
      handle: `user_${userId.slice(0, 8)}`,
      name: "Alguém",
      email: `${userId.slice(0, 8)}@example.com`,
      notificationPreferences: { expenses: true, settlements: true, nudges: true },
    }),
    groups: [],
    serverTime: "2026-01-01T00:00:00.000Z",
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockResolvedValue(successBody(ACCOUNT_A));
  sessionUserId.mockResolvedValue(ACCOUNT_A);
  requestKeyringSyncMock.mockResolvedValue();
  withdrawWebPushPreviewMock.mockResolvedValue();
  completeMock.mockImplementation(async () => []);
  wipeKeystore.mockResolvedValue();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("deleteAccount with a linked Apple ID", () => {
  it("collects a fresh Apple authorization in the iOS app and retries once", async () => {
    appleAvailable.mockReturnValue(true);
    reauthorizeApple.mockResolvedValue({ status: "authorized", authorizationCode: "fresh-code" });
    registerAppleCredential.mockResolvedValue(undefined);
    fetchMock.mockResolvedValueOnce(appleRefusalBody()).mockResolvedValueOnce(successBody(ACCOUNT_A));

    const result = await deleteAccount(ACCOUNT_A);

    expect(result).toEqual({ ok: true, userId: ACCOUNT_A });
    expect(registerAppleCredential).toHaveBeenCalledWith("fresh-code");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const [, request] of fetchMock.mock.calls) {
      expect(request.body).toBe(JSON.stringify({ confirmation: "EXCLUIR", expectedUserId: ACCOUNT_A }));
    }
  });

  it("does not register or retry when another account signs in during the Apple sheet", async () => {
    appleAvailable.mockReturnValue(true);
    const sheet = Promise.withResolvers<{ status: "authorized"; authorizationCode: string }>();
    reauthorizeApple.mockReturnValueOnce(sheet.promise);
    fetchMock.mockResolvedValueOnce(appleRefusalBody());
    const pending = deleteAccount(ACCOUNT_A);
    await vi.waitFor(() => expect(reauthorizeApple).toHaveBeenCalled());

    startNewSession();
    sessionUserId.mockResolvedValue(ACCOUNT_B);
    sheet.resolve({ status: "authorized", authorizationCode: "fresh-code" });

    await expect(pending).resolves.toEqual({ ok: false, code: "unauthenticated" });
    expect(registerAppleCredential).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(wipeKeystore).not.toHaveBeenCalled();
  });

  it("returns the refusal without deleting when the Apple sheet is cancelled", async () => {
    appleAvailable.mockReturnValue(true);
    reauthorizeApple.mockResolvedValue({ status: "cancelled" });
    fetchMock.mockResolvedValueOnce(appleRefusalBody());

    expect(await deleteAccount(ACCOUNT_A)).toEqual({ ok: false, code: "apple_reauthorization_required" });
    expect(registerAppleCredential).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(completeMock).not.toHaveBeenCalled();
  });

  it("returns the refusal outside the iOS app without opening any sheet", async () => {
    appleAvailable.mockReturnValue(false);
    fetchMock.mockResolvedValueOnce(appleRefusalBody());

    expect(await deleteAccount(ACCOUNT_A)).toEqual({ ok: false, code: "apple_reauthorization_required" });
    expect(reauthorizeApple).not.toHaveBeenCalled();
  });
});

describe("deleteAccount", () => {
  it("wipes only the matching account after a successful response", async () => {
    await expect(deleteAccount(ACCOUNT_A)).resolves.toEqual({ ok: true, userId: ACCOUNT_A });

    expect(fetchMock).toHaveBeenCalledWith("/api/account/delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirmation: "EXCLUIR", expectedUserId: ACCOUNT_A }),
      signal: expect.any(AbortSignal),
    });
    expect(completeMock).toHaveBeenCalledWith(ACCOUNT_A, currentSession(), undefined);
    expect(removeAccountDraft).toHaveBeenCalledWith(ACCOUNT_A);
    expect(removeConfirmationPreferences).toHaveBeenCalledWith(ACCOUNT_A);
    expect(removeOnboardingTour).toHaveBeenCalledWith(ACCOUNT_A);
    expect(removeChosenBank).toHaveBeenCalledWith(ACCOUNT_A);
    expect(removeNativePushConsent).toHaveBeenCalledWith(ACCOUNT_A);
    expect(withdrawWebPushPreviewMock).toHaveBeenCalledWith(ACCOUNT_A);
    expect(revokeAiConsent).toHaveBeenCalledWith(ACCOUNT_A);
    expect(wipeKeystore).toHaveBeenCalledOnce();
    expect(wipeKeystore).toHaveBeenCalledWith(ACCOUNT_A);
  });

  it("still wipes A alone if B signs in before the deletion response arrives", async () => {
    const response = Promise.withResolvers<Response>();
    fetchMock.mockReturnValueOnce(response.promise);
    const startedIn = currentSession();
    const pending = deleteAccount(ACCOUNT_A);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

    startNewSession();
    sessionUserId.mockResolvedValue(ACCOUNT_B);
    response.resolve(successBody(ACCOUNT_A));

    await expect(pending).resolves.toEqual({ ok: true, userId: ACCOUNT_A });
    // The sign-out still receives the session the deletion started under,
    // not the one B's sign-in moved to.
    expect(completeMock).toHaveBeenCalledWith(ACCOUNT_A, startedIn, undefined);
    expect(removeAccountDraft).toHaveBeenCalledWith(ACCOUNT_A);
    expect(wipeKeystore).toHaveBeenCalledOnce();
    expect(wipeKeystore).toHaveBeenCalledWith(ACCOUNT_A);
  });

  it("does not erase keys if the response names a different account from the request", async () => {
    fetchMock.mockResolvedValueOnce(successBody(ACCOUNT_B));

    await expect(deleteAccount(ACCOUNT_A)).resolves.toEqual({ ok: false, code: "deletion_failed", retryable: true });

    expect(completeMock).not.toHaveBeenCalled();
    expect(removeAccountDraft).not.toHaveBeenCalled();
    expect(wipeKeystore).not.toHaveBeenCalled();
  });

  it("does not submit a request without a signed-in account", async () => {
    sessionUserId.mockResolvedValueOnce(null);

    await expect(deleteAccount(ACCOUNT_A)).resolves.toEqual({ ok: false, code: "unauthenticated" });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(wipeKeystore).not.toHaveBeenCalled();
  });

  it("reports an unknown outcome when the request is still pending after 30 seconds", async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementationOnce(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        }),
    );
    const pending = deleteAccount(ACCOUNT_A);
    const settled = vi.fn();
    pending.catch(settled);

    await vi.advanceTimersByTimeAsync(29_999);
    expect(settled).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    await expect(pending).rejects.toBeInstanceOf(AccountDeletionOutcomeUnknownError);
    expect(completeMock).not.toHaveBeenCalled();
    expect(wipeKeystore).not.toHaveBeenCalled();
  });

  it("reports an unknown outcome when the connection drops before a response", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));

    await expect(deleteAccount(ACCOUNT_A)).rejects.toBeInstanceOf(AccountDeletionOutcomeUnknownError);
    expect(completeMock).not.toHaveBeenCalled();
    expect(wipeKeystore).not.toHaveBeenCalled();
  });

  it("reports an unknown outcome when the response body is not JSON", async () => {
    fetchMock.mockResolvedValueOnce(new Response("<html>504 Gateway Time-out</html>", { status: 504 }));

    await expect(deleteAccount(ACCOUNT_A)).rejects.toBeInstanceOf(AccountDeletionOutcomeUnknownError);
    expect(completeMock).not.toHaveBeenCalled();
  });

  it("completes the local wipe when a retry follows an unknown outcome", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValueOnce(successBody(ACCOUNT_A));

    await expect(deleteAccount(ACCOUNT_A)).rejects.toBeInstanceOf(AccountDeletionOutcomeUnknownError);
    expect(completeMock).not.toHaveBeenCalled();

    await expect(deleteAccount(ACCOUNT_A)).resolves.toEqual({ ok: true, userId: ACCOUNT_A });
    expect(completeMock).toHaveBeenCalledWith(ACCOUNT_A, currentSession(), undefined);
    expect(wipeKeystore).toHaveBeenCalledWith(ACCOUNT_A);
  });

  it("does not submit a request if auth changes before the account is captured", async () => {
    const session = Promise.withResolvers<string | null>();
    sessionUserId.mockReturnValueOnce(session.promise);
    const pending = deleteAccount(ACCOUNT_A);

    startNewSession();
    session.resolve(ACCOUNT_A);

    await expect(pending).resolves.toEqual({ ok: false, code: "unauthenticated" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(wipeKeystore).not.toHaveBeenCalled();
  });

  it("runs the remaining cleanup and reports the keystore wipe failure without retrying it", async () => {
    const signOutError = new Error("sign-out failed");
    const draftError = new Error("quota exceeded");
    const wipeError = new Error("indexeddb busy");
    completeMock.mockResolvedValueOnce([signOutError]);
    removeAccountDraft.mockImplementationOnce(() => {
      throw draftError;
    });
    wipeKeystore.mockRejectedValueOnce(wipeError);

    const pending = deleteAccount(ACCOUNT_A);
    await expect(pending).rejects.toBeInstanceOf(AccountLocalWipeError);
    await expect(pending).rejects.toMatchObject({ causes: [signOutError, draftError, wipeError] });

    expect(removeConfirmationPreferences).toHaveBeenCalledWith(ACCOUNT_A);
    expect(removeOnboardingTour).toHaveBeenCalledWith(ACCOUNT_A);
    expect(removeNativePushConsent).toHaveBeenCalledWith(ACCOUNT_A);
    expect(revokeAiConsent).toHaveBeenCalledWith(ACCOUNT_A);
    expect(wipeKeystore).toHaveBeenCalledOnce();
    expect(wipeKeystore).toHaveBeenCalledWith(ACCOUNT_A);
  });

  it("reports a failed preview-key removal and still wipes the keystore", async () => {
    const previewError = new Error("indexeddb busy");
    withdrawWebPushPreviewMock.mockRejectedValueOnce(previewError);

    const pending = deleteAccount(ACCOUNT_A);
    await expect(pending).rejects.toBeInstanceOf(AccountLocalWipeError);
    await expect(pending).rejects.toMatchObject({ causes: [previewError] });

    expect(withdrawWebPushPreviewMock).toHaveBeenCalledWith(ACCOUNT_A);
    expect(wipeKeystore).toHaveBeenCalledWith(ACCOUNT_A);
  });

  it("keeps the deletion_failed result when the response does not decode", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ hello: "world" }),
    } as Response);

    await expect(deleteAccount(ACCOUNT_A)).resolves.toEqual({
      ok: false,
      code: "deletion_failed",
      retryable: true,
    });
    expect(completeMock).not.toHaveBeenCalled();
    expect(wipeKeystore).not.toHaveBeenCalled();
  });

  it("hands the caller's own-sign-out confirmation down to the local sign-out", async () => {
    const confirmed = vi.fn<(session: Session) => void>();

    await expect(deleteAccount(ACCOUNT_A, confirmed)).resolves.toEqual({ ok: true, userId: ACCOUNT_A });

    expect(completeMock).toHaveBeenCalledWith(ACCOUNT_A, currentSession(), confirmed);
  });
});

describe("previewAccountDeletion", () => {
  it("reads the ledger only after the live session confirms the account", async () => {
    rpcMock.mockReturnValueOnce(bootstrapWire(ACCOUNT_A));
    sessionUserId.mockResolvedValue(ACCOUNT_A);

    await expect(previewAccountDeletion(ACCOUNT_A)).resolves.toEqual({ affectedGroups: [] });

    expect(rpcMock).toHaveBeenCalledOnce();
    expect(rpcMock).toHaveBeenCalledWith("bootstrap_ledger", { p_chat_version: 1 }, decodeSealedLedgerBootstrap);
    expect(ensureAccountKeysMock).toHaveBeenCalledWith(ACCOUNT_A);
    expect(requestKeyringSyncMock).toHaveBeenCalledOnce();
  });

  it("loads the account's keys before it reads the ledger", async () => {
    const keys = Promise.withResolvers<void>();
    ensureAccountKeysMock.mockReturnValueOnce(keys.promise);
    rpcMock.mockReturnValueOnce(bootstrapWire(ACCOUNT_A));
    sessionUserId.mockResolvedValue(ACCOUNT_A);

    const pending = previewAccountDeletion(ACCOUNT_A);
    await vi.waitFor(() => expect(ensureAccountKeysMock).toHaveBeenCalledWith(ACCOUNT_A));
    expect(rpcMock).not.toHaveBeenCalled();

    keys.resolve();
    await expect(pending).resolves.toEqual({ affectedGroups: [] });
    expect(requestKeyringSyncMock).toHaveBeenCalledOnce();
  });

  it("refuses to read the ledger when its epoch ends while keys load", async () => {
    const keys = Promise.withResolvers<void>();
    ensureAccountKeysMock.mockReturnValueOnce(keys.promise);
    sessionUserId.mockResolvedValue(ACCOUNT_A);

    const pending = previewAccountDeletion(ACCOUNT_A);
    await vi.waitFor(() => expect(ensureAccountKeysMock).toHaveBeenCalledWith(ACCOUNT_A));
    startNewSession();
    keys.resolve();

    await expect(pending).rejects.toMatchObject({ code: "unauthenticated" });
    expect(rpcMock).not.toHaveBeenCalled();
    expect(requestKeyringSyncMock).not.toHaveBeenCalled();
  });

  it("refuses to read another account's groups", async () => {
    sessionUserId.mockResolvedValue(ACCOUNT_B);

    await expect(previewAccountDeletion(ACCOUNT_A)).rejects.toMatchObject({ code: "unauthenticated" });

    expect(rpcMock).not.toHaveBeenCalled();
    expect(requestKeyringSyncMock).not.toHaveBeenCalled();
  });

  it("refuses to report a preview that outlived its epoch", async () => {
    const response = Promise.withResolvers<unknown>();
    rpcMock.mockReturnValueOnce(response.promise);
    const pending = previewAccountDeletion(ACCOUNT_A);
    await vi.waitFor(() => expect(rpcMock).toHaveBeenCalled());

    startNewSession();
    response.resolve(bootstrapWire(ACCOUNT_A));

    await expect(pending).rejects.toMatchObject({ code: "unauthenticated" });
  });
});
