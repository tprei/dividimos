import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountLocalWipeError, deleteAccount } from "./account-deletion";

const ACCOUNT_A = "0a000000-0000-4000-8000-00000000000a";
const ACCOUNT_B = "0b000000-0000-4000-8000-00000000000b";
const fetchMock = vi.fn();
const sessionUserId = vi.fn<() => Promise<string | null>>();
let authGeneration: number;

vi.mock("./client", () => ({
  getAuthGeneration: () => authGeneration,
  onAuthGenerationChange: () => () => undefined,
}));

const withdrawWebPushPreviewMock = vi.fn<(userId: string) => Promise<void>>();

vi.mock("./keyring", () => ({
  withdrawWebPushPreview: (userId: string) => withdrawWebPushPreviewMock(userId),
}));

const completeMock = vi.fn<
  (userId: string, auth: number, onConfirmed?: (auth: number) => void) => Promise<unknown[]>
>();

vi.mock("./auth", () => ({
  currentSessionUserId: () => sessionUserId(),
  completeAccountDeletionSignOut: (userId: string, auth: number, onConfirmed?: (auth: number) => void) =>
    completeMock(userId, auth, onConfirmed),
}));

const removeAccountDraft = vi.fn();
const removeConfirmationPreferences = vi.fn();
const removeOnboardingTour = vi.fn();
const removeNativePushConsent = vi.fn();
const revokeAiConsent = vi.fn();
const wipeKeystore = vi.fn<(userId: string) => Promise<void>>();

vi.mock("@/lib/bill-draft-isolation", () => ({
  removeAccountDraft: (...args: unknown[]) => removeAccountDraft(...(args as [string])),
}));
vi.mock("@/lib/confirmation-preferences", () => ({
  removeConfirmationPreferences: (...args: unknown[]) =>
    removeConfirmationPreferences(...(args as [string])),
}));
vi.mock("@/hooks/use-onboarding-tour", () => ({
  removeOnboardingTour: (...args: unknown[]) => removeOnboardingTour(...(args as [string])),
}));
vi.mock("@/lib/push/native-consent", () => ({
  removeNativePushConsent: (...args: unknown[]) => removeNativePushConsent(...(args as [string])),
}));
vi.mock("@/lib/ai-consent", () => ({
  revokeAiConsent: (...args: unknown[]) => revokeAiConsent(...(args as [string])),
}));

vi.mock("@/lib/e2ee/keystore", () => ({
  wipeKeystore: (userId: string) => wipeKeystore(userId),
}));

const appleAvailable = vi.fn(() => false);
const reauthorizeApple = vi.fn();
vi.mock("@/lib/capacitor/auth", () => ({
  isAppleSignInAvailable: () => appleAvailable(),
  reauthorizeApple: () => reauthorizeApple(),
}));

const registerAppleCredential = vi.fn<(code: string) => Promise<void>>();
vi.mock("./apple-credential", () => ({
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

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  authGeneration = 0;
  fetchMock.mockResolvedValue(successBody(ACCOUNT_A));
  sessionUserId.mockResolvedValue(ACCOUNT_A);
  withdrawWebPushPreviewMock.mockResolvedValue();
  completeMock.mockImplementation(async () => []);
  wipeKeystore.mockResolvedValue();
});

afterEach(() => {
  vi.restoreAllMocks();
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

    authGeneration += 1;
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
    });
    expect(completeMock).toHaveBeenCalledWith(ACCOUNT_A, 0, undefined);
    expect(removeAccountDraft).toHaveBeenCalledWith(ACCOUNT_A);
    expect(removeConfirmationPreferences).toHaveBeenCalledWith(ACCOUNT_A);
    expect(removeOnboardingTour).toHaveBeenCalledWith(ACCOUNT_A);
    expect(removeNativePushConsent).toHaveBeenCalledWith(ACCOUNT_A);
    expect(withdrawWebPushPreviewMock).toHaveBeenCalledWith(ACCOUNT_A);
    expect(revokeAiConsent).toHaveBeenCalledWith(ACCOUNT_A);
    expect(wipeKeystore).toHaveBeenCalledOnce();
    expect(wipeKeystore).toHaveBeenCalledWith(ACCOUNT_A);
  });

  it("still wipes A alone if B signs in before the deletion response arrives", async () => {
    const response = Promise.withResolvers<Response>();
    fetchMock.mockReturnValueOnce(response.promise);
    const pending = deleteAccount(ACCOUNT_A);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

    authGeneration += 1;
    sessionUserId.mockResolvedValue(ACCOUNT_B);
    response.resolve(successBody(ACCOUNT_A));

    await expect(pending).resolves.toEqual({ ok: true, userId: ACCOUNT_A });
    // The sign-out still receives the generation the deletion started under,
    // not the one B's sign-in moved to.
    expect(completeMock).toHaveBeenCalledWith(ACCOUNT_A, 0, undefined);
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

  it("does not submit a request if auth changes before the account is captured", async () => {
    const session = Promise.withResolvers<string | null>();
    sessionUserId.mockReturnValueOnce(session.promise);
    const pending = deleteAccount(ACCOUNT_A);

    authGeneration += 1;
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
    removeAccountDraft.mockImplementationOnce(() => { throw draftError; });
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
    const confirmed = vi.fn<(auth: number) => void>();

    await expect(deleteAccount(ACCOUNT_A, confirmed)).resolves.toEqual({ ok: true, userId: ACCOUNT_A });

    expect(completeMock).toHaveBeenCalledWith(ACCOUNT_A, 0, confirmed);
  });
});
