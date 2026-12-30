import { beforeEach, describe, expect, it, vi } from "vitest";
import { stageLinkAuthHandoff } from "@/account/infrastructure/sign-in-handoff";
import type { LedgerBootstrap } from "@/groups/domain/group";
import type { Me } from "@/people/domain/person";
import { useAppStore } from "@/store/app-store";
import { useKeyStore } from "@/keys/application/keys-store";
import {
  attachAuthListener,
  completeAccountDeletionSignOut,
  removeLocalAccountKeys,
  signOut,
  isDeletionSession,
} from "./sign-in-listener";
import { rpc } from "@/shared/backend/rpc";
import { startUp } from "./start-up";
import { beginRead, trackedRead } from "@/store/read-status";
import { currentSession, startNewSession, type Session } from "@/shared/backend/session";

vi.mock("@/shared/backend/rpc", () => ({
  rpc: vi.fn(),
  getSupabase: vi.fn(),
}));
vi.mock("@/rooms/application/load-rooms", async () => ({
  ...(await vi.importActual<object>("@/rooms/application/load-rooms")),
  loadMyOpenRooms: vi.fn(async () => {}),
  loadHostedRooms: vi.fn(async () => {}),
}));
vi.mock("@/people/infrastructure/block-rpc", async () => ({
  ...(await vi.importActual<object>("@/people/infrastructure/block-rpc")),
  readUserBlocks: vi.fn(async () => []),
}));

const mockDetachPush = vi.fn(async () => {});
const mockLocalDetach = vi.fn<(accountId: string | null) => void>();
vi.mock("@/notifications/application/turn-off-push", () => ({
  detachPushForSignOut: () => mockDetachPush(),
  detachLocalPushForSignOut: (accountId: string | null) => mockLocalDetach(accountId),
}));

const mockForgetGoogle = vi.fn<() => Promise<void>>();
const mockForgetApple = vi.fn<() => Promise<void>>();
vi.mock("@/account/infrastructure/native-sign-in", () => ({
  forgetGoogleAccount: () => mockForgetGoogle(),
  forgetAppleAccount: () => mockForgetApple(),
}));

const mockClearPendingSignInName = vi.fn();
vi.mock("@/account/infrastructure/pending-sign-in-name", () => ({
  clearPendingSignInName: () => mockClearPendingSignInName(),
}));

const mockSignOut = vi.fn();
vi.mock("@/settlements/application/charge-someone", () => ({
  clearPendingChargeCancellations: vi.fn(),
}));

const mockClearSessionCaches = vi.fn();
vi.mock("@/account/infrastructure/session-caches", () => ({
  clearSessionCaches: (...args: unknown[]) => mockClearSessionCaches(...args),
}));

const mockEnsureAccountKeys = vi.fn<(userId: string) => Promise<void>>();
const mockSyncKeyrings = vi.fn<() => Promise<void>>();
vi.mock("@/keys/application/unlock-account", () => ({
  unlockAccountKeys: (userId: string) => mockEnsureAccountKeys(userId),
  settleAccountKeys: async () => {},
}));
vi.mock("@/keys/application/load-group-keys", () => ({
  loadGroupKeys: () => mockSyncKeyrings(),
  requestGroupKeys: async () => {},
}));

const mockWipeKeystore = vi.fn<(userId: string) => Promise<void>>();
const mockCloseKeystore = vi.fn<(userId: string) => Promise<void>>();
vi.mock("@/keys/infrastructure/key-database", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  wipeKeystore: (userId: string) => mockWipeKeystore(userId),
  closeKeystore: (userId: string) => mockCloseKeystore(userId),
}));

const mockClosePreviewSession = vi.fn<(input: { namespace: string; userId: string }) => Promise<void>>();
vi.mock("@/keys/infrastructure/preview-key-storage", () => ({
  closeWebPushPreviewSession: (input: { namespace: string; userId: string }) => mockClosePreviewSession(input),
}));

const mockWipeLedgerCache = vi.fn<() => Promise<void>>();
vi.mock("@/ledger/infrastructure/ledger-cache", async () => ({
  ...(await vi.importActual<typeof import("@/ledger/infrastructure/ledger-cache")>(
    "@/ledger/infrastructure/ledger-cache",
  )),
  wipeLedgerCache: () => mockWipeLedgerCache(),
}));

type AuthEvent = "SIGNED_IN" | "SIGNED_OUT" | "TOKEN_REFRESHED" | "INITIAL_SESSION" | "USER_UPDATED";
type AuthHandler = (event: AuthEvent, session: { user: { id: string } } | null) => void;

const handlers: AuthHandler[] = [];
const unsubscribe = vi.fn();
let sessionUserId: string | null;
const mockGetSession = vi.fn<() => Promise<{ data: { session: Parameters<AuthHandler>[1] }; error: null }>>();

function me(id: string): Me {
  return {
    id,
    handle: `user_${id}`,
    name: "Alguém",
    avatarUrl: null,
    isBot: false,
    email: `${id}@example.com`,
    onboarded: true,
    notificationPreferences: { expenses: true, settlements: true, nudges: true },
  };
}

function bootstrapFor(id: string): { me: Me; groups: never[]; serverTime: string } {
  return { me: me(id), groups: [], serverTime: "2026-01-01T00:00:00.000Z" };
}

function authSession(userId: string | null): Parameters<AuthHandler>[1] {
  return userId === null ? null : { user: { id: userId } };
}

function emit(event: AuthEvent, userId: string | null) {
  if (event === "SIGNED_OUT" || event === "SIGNED_IN") sessionUserId = userId;
  for (const handler of handlers) handler(event, authSession(userId));
}

beforeEach(async () => {
  vi.clearAllMocks();
  sessionUserId = "user-a";
  handlers.length = 0;
  useAppStore.getState().reset();
  const { useDraftStore } = await import("@/expenses/application/draft-store");
  useDraftStore.getState().reset();
  useKeyStore.getState().reset();
  window.localStorage.clear();
  window.sessionStorage.clear();
  // Listener-driven re-bootstraps must not consume a queued response; only the
  // requests a test explicitly resolves are allowed to settle.
  vi.mocked(rpc).mockImplementation(() => new Promise(() => {}) as never);
  mockSignOut.mockImplementation(async () => {
    emit("SIGNED_OUT", null);
    return { error: null };
  });
  mockGetSession.mockImplementation(async () => ({ data: { session: authSession(sessionUserId) }, error: null }));
  mockEnsureAccountKeys.mockResolvedValue();
  mockSyncKeyrings.mockResolvedValue();
  mockForgetGoogle.mockResolvedValue();
  mockForgetApple.mockResolvedValue();
  mockDetachPush.mockResolvedValue();
  mockWipeKeystore.mockResolvedValue();
  mockCloseKeystore.mockResolvedValue();
  mockClosePreviewSession.mockResolvedValue();
  mockWipeLedgerCache.mockResolvedValue();

  const { getSupabase } = await import("@/shared/backend/rpc");
  vi.mocked(getSupabase).mockReturnValue({
    auth: {
      onAuthStateChange: (handler: AuthHandler) => {
        handlers.push(handler);
        return { data: { subscription: { unsubscribe } } };
      },
      getSession: () => mockGetSession(),
      signOut: (...args: unknown[]) => mockSignOut(...args),
    },
  } as never);
});

describe("account deletion sign-out", () => {
  it("runs the shared teardown once without archiving a deleted draft or erasing keys itself", async () => {
    const { useDraftStore } = await import("@/expenses/application/draft-store");
    const { setDraftOwner } = await import("@/expenses/application/draft-owner");
    useDraftStore.getState().createExpense("Draft from deleted account", "itemized");
    setDraftOwner("user-a");
    const draftArchive = `${useDraftStore.persist.getOptions().name}:user-a`;
    sessionStorage.setItem("dividimos.link-auth-handoff", "recipient-key");
    localStorage.setItem("dividimos:claim-token:guest", "deleted-claim");
    useAppStore.getState().applyLedgerBootstrap(bootstrapFor("user-a"));
    useKeyStore.getState().setUserId("user-a");
    const onSignedOut = vi.fn();
    const stop = attachAuthListener(onSignedOut, () => {});

    await expect(completeAccountDeletionSignOut("user-a", currentSession())).resolves.toEqual([]);

    expect(mockSignOut).toHaveBeenCalledWith({ scope: "local" });
    // Both identity reads guard writes: before the native forgets and before
    // the sign-out itself. Confirming after the sign-out reads none.
    expect(mockGetSession).toHaveBeenCalledTimes(2);
    expect(mockLocalDetach).toHaveBeenCalledWith("user-a");
    expect(onSignedOut).not.toHaveBeenCalled();
    expect(isDeletionSession(currentSession())).toBe(true);
    expect(mockCloseKeystore).toHaveBeenCalledWith("user-a");
    expect(mockClosePreviewSession).toHaveBeenCalledWith(expect.objectContaining({ userId: "user-a" }));
    expect(mockWipeLedgerCache).toHaveBeenCalledOnce();
    expect(mockWipeKeystore).not.toHaveBeenCalled();
    expect(useAppStore.getState().me).toBeNull();
    expect(useKeyStore.getState().userId).toBeNull();
    expect(useDraftStore.getState().expense).toBeNull();
    expect(localStorage.getItem(draftArchive)).toBeNull();
    expect(sessionStorage.getItem("dividimos.link-auth-handoff")).toBeNull();
    expect(localStorage.getItem("dividimos:claim-token:guest")).toBeNull();
    stop();
  });

  it("clears the ledger cache only once when the sign-out event was queued for hydration", async () => {
    useAppStore.setState({ hydrated: false });
    const onSignedOut = vi.fn();
    const stop = attachAuthListener(onSignedOut, () => {});

    await expect(completeAccountDeletionSignOut("user-a", currentSession())).resolves.toEqual([]);

    expect(onSignedOut).not.toHaveBeenCalled();
    expect(mockWipeLedgerCache).toHaveBeenCalledOnce();
    stop();
  });

  it("does not reset or sign out the current session when another account was deleted", async () => {
    sessionUserId = "user-b";
    useAppStore.getState().applyLedgerBootstrap(bootstrapFor("user-b"));
    sessionStorage.setItem("dividimos.link-auth-handoff", "current-key");

    const confirmed = vi.fn();
    await expect(completeAccountDeletionSignOut("user-a", currentSession(), confirmed)).resolves.toEqual([]);

    expect(confirmed).not.toHaveBeenCalled();
    expect(mockSignOut).not.toHaveBeenCalled();
    expect(mockForgetGoogle).not.toHaveBeenCalled();
    expect(mockForgetApple).not.toHaveBeenCalled();
    expect(mockCloseKeystore).not.toHaveBeenCalled();
    expect(mockWipeLedgerCache).not.toHaveBeenCalled();
    expect(useAppStore.getState().me?.id).toBe("user-b");
    expect(sessionStorage.getItem("dividimos.link-auth-handoff")).toBe("current-key");
  });

  it("leaves the new session alone when it starts during native credential cleanup", async () => {
    const forget = Promise.withResolvers<void>();
    mockForgetGoogle.mockReturnValueOnce(forget.promise);
    const stop = attachAuthListener(
      () => {},
      () => {},
      { userId: "user-a" },
    );
    const confirmed = vi.fn();
    const pending = completeAccountDeletionSignOut("user-a", currentSession(), confirmed);
    await vi.waitFor(() => expect(mockForgetGoogle).toHaveBeenCalled());

    emit("SIGNED_IN", "user-b");
    sessionStorage.setItem("dividimos.link-auth-handoff", "current-key");
    forget.resolve();
    await expect(pending).resolves.toEqual([]);

    expect(confirmed).not.toHaveBeenCalled();
    expect(mockSignOut).not.toHaveBeenCalled();
    expect(mockForgetApple).not.toHaveBeenCalled();
    expect(mockWipeLedgerCache).toHaveBeenCalledOnce();
    expect(sessionStorage.getItem("dividimos.link-auth-handoff")).toBe("current-key");
    stop();
  });

  it("clears the deleted account's runtime and reports a failed local sign-out", async () => {
    const failure = new Error("local sign-out failed");
    mockSignOut.mockResolvedValueOnce({ error: failure });
    useAppStore.getState().applyLedgerBootstrap(bootstrapFor("user-a"));

    await expect(completeAccountDeletionSignOut("user-a", currentSession())).resolves.toEqual([failure]);

    expect(useAppStore.getState().me).toBeNull();
    expect(mockWipeLedgerCache).toHaveBeenCalledOnce();
  });

  it("refuses a stale starting generation even for the same owner", async () => {
    const stale = currentSession();
    startNewSession();
    const stop = attachAuthListener(
      () => {},
      () => {},
      { userId: "user-a" },
    );
    useAppStore.getState().applyLedgerBootstrap(bootstrapFor("user-a"));

    await expect(completeAccountDeletionSignOut("user-a", stale)).resolves.toEqual([]);

    expect(mockForgetGoogle).not.toHaveBeenCalled();
    expect(mockSignOut).not.toHaveBeenCalled();
    expect(mockCloseKeystore).not.toHaveBeenCalled();
    expect(mockWipeLedgerCache).not.toHaveBeenCalled();
    expect(useAppStore.getState().me?.id).toBe("user-a");
    stop();
  });

  it("confirms its own sign-out with the generation the teardown left behind", async () => {
    const confirmed = vi.fn<(session: Session) => void>();
    const stop = attachAuthListener(
      () => {},
      () => {},
      { userId: "user-a" },
    );
    const before = currentSession();

    await expect(completeAccountDeletionSignOut("user-a", before, confirmed)).resolves.toEqual([]);

    expect(confirmed).toHaveBeenCalledOnce();
    expect(confirmed).toHaveBeenCalledWith(currentSession());
    expect(currentSession().id).toBe(before.id + 1);
    stop();
  });

  it("confirms the fallback teardown the same way when no listener is attached", async () => {
    const confirmed = vi.fn<(session: Session) => void>();
    const before = currentSession();

    await expect(completeAccountDeletionSignOut("user-a", before, confirmed)).resolves.toEqual([]);

    expect(confirmed).toHaveBeenCalledOnce();
    expect(confirmed).toHaveBeenCalledWith(currentSession());
    expect(currentSession().id).toBe(before.id + 1);
    expect(mockWipeLedgerCache).toHaveBeenCalledOnce();
  });

  it("keeps archiving drafts for ordinary sign-outs without the marker", async () => {
    const { useDraftStore } = await import("@/expenses/application/draft-store");
    const { setDraftOwner, archiveCurrentDraft } = await import("@/expenses/application/draft-owner");
    useDraftStore.setState({ expense: null, items: [] });
    setDraftOwner("user-b");
    archiveCurrentDraft("user-b");
    const archiveKey = `${useDraftStore.persist.getOptions().name}:user-b`;
    expect(window.localStorage.getItem(archiveKey)).not.toBeNull();

    const stop = attachAuthListener(
      () => {},
      () => {},
    );

    emit("SIGNED_OUT", null);

    expect(window.localStorage.getItem(archiveKey)).not.toBeNull();
    stop();
  });
});

describe("bootstrap account epoch", () => {
  function queueBootstrapOnce(bootstrap: Promise<LedgerBootstrap>): void {
    vi.mocked(rpc).mockReturnValueOnce(bootstrap as never);
  }

  it("drops a pending bootstrap after sign-out but keeps a same-user refresh", async () => {
    const detach = attachAuthListener(
      () => {},
      () => {},
    );

    const first = Promise.withResolvers<LedgerBootstrap>();
    queueBootstrapOnce(first.promise);
    const pending = startUp();

    emit("SIGNED_OUT", null);
    first.resolve(bootstrapFor("user-a"));
    await pending;

    expect(useAppStore.getState().me).toBeNull();

    const second = Promise.withResolvers<LedgerBootstrap>();
    queueBootstrapOnce(second.promise);
    const afterRefresh = startUp();
    emit("TOKEN_REFRESHED", "user-a");
    second.resolve(bootstrapFor("user-a"));
    await afterRefresh;

    expect(useAppStore.getState().me?.id).toBe("user-a");
    detach();
  });

  it("reboots the same account after a sign-out event", async () => {
    const detach = attachAuthListener(
      () => {},
      () => {},
    );
    useAppStore.getState().applyLedgerBootstrap(bootstrapFor("user-a"));

    emit("SIGNED_OUT", null);

    const fresh = Promise.withResolvers<LedgerBootstrap>();
    queueBootstrapOnce(fresh.promise);
    emit("SIGNED_IN", "user-a");
    fresh.resolve(bootstrapFor("user-a"));

    await vi.waitFor(() => expect(useAppStore.getState().me?.id).toBe("user-a"));
    detach();
  });

  it("drops account A's pending bootstrap across A to B to A", async () => {
    const detach = attachAuthListener(
      () => {},
      () => {},
    );
    useAppStore.getState().applyLedgerBootstrap(bootstrapFor("user-a"));

    const stale = Promise.withResolvers<LedgerBootstrap>();
    queueBootstrapOnce(stale.promise);
    const pending = startUp();

    // Signing in as B resets the store; signing back in as A must still be
    // treated as a new identity even though the store is momentarily empty.
    emit("SIGNED_IN", "user-b");
    emit("SIGNED_IN", "user-a");

    stale.resolve(bootstrapFor("user-a"));
    await pending;

    expect(useAppStore.getState().me).toBeNull();
    detach();
  });

  it("ignores a repeated sign-in for the same user", async () => {
    const detach = attachAuthListener(
      () => {},
      () => {},
    );
    useAppStore.getState().applyLedgerBootstrap(bootstrapFor("user-a"));

    emit("SIGNED_IN", "user-a");
    emit("INITIAL_SESSION", "user-a");

    expect(useAppStore.getState().me?.id).toBe("user-a");
    expect(rpc).not.toHaveBeenCalled();
    detach();
  });

  it("does not let a torn-down root publish into a remounted root", async () => {
    const detach = attachAuthListener(
      () => {},
      () => {},
    );

    const stale = Promise.withResolvers<LedgerBootstrap>();
    queueBootstrapOnce(stale.promise);
    const pending = startUp();

    detach();
    attachAuthListener(
      () => {},
      () => {},
    );

    stale.resolve(bootstrapFor("user-a"));
    await pending;

    expect(useAppStore.getState().me).toBeNull();
  });
  it("ignores an auth event queued after the listener is detached", () => {
    const detach = attachAuthListener(
      () => {},
      () => {},
    );
    useAppStore.getState().applyLedgerBootstrap(bootstrapFor("user-a"));

    detach();
    emit("SIGNED_OUT", null);

    expect(useAppStore.getState().me?.id).toBe("user-a");
  });

  it("starts a fresh request instead of reusing an invalidated one", async () => {
    const detach = attachAuthListener(
      () => {},
      () => {},
    );

    const stale = Promise.withResolvers<LedgerBootstrap>();
    queueBootstrapOnce(stale.promise);
    const pending = startUp();

    emit("SIGNED_OUT", null);

    const fresh = Promise.withResolvers<LedgerBootstrap>();
    queueBootstrapOnce(fresh.promise);
    const next = startUp();
    expect(rpc).toHaveBeenCalledTimes(2);

    stale.resolve(bootstrapFor("user-a"));
    fresh.resolve(bootstrapFor("user-b"));
    await Promise.all([pending, next]);

    expect(useAppStore.getState().me?.id).toBe("user-b");
    detach();
  });

  it("keeps the pending bootstrap when SIGNED_IN arrives before store hydration completes", async () => {
    useAppStore.setState({ hydrated: false, me: null });
    const initialGen = currentSession();

    const detach = attachAuthListener(
      () => {},
      () => {},
    );

    const first = Promise.withResolvers<LedgerBootstrap>();
    queueBootstrapOnce(first.promise);
    const pending = startUp();

    emit("SIGNED_IN", "user-a");

    useAppStore.setState({ hydrated: true, me: me("user-a") });

    first.resolve(bootstrapFor("user-a"));
    await pending;

    expect(currentSession()).toBe(initialGen);
    expect(useAppStore.getState().me?.id).toBe("user-a");
    detach();
  });
});

it("keeps an anonymous handoff on first login and clears all link caches on switch or sign-out", () => {
  const detach = attachAuthListener(
    () => {},
    () => {},
    { userId: null, preserveRuntimeOnDetach: true },
  );
  const link = { kind: "invite", token: "I".repeat(32), linkKey: "K".repeat(43) } as const;
  const cacheKey = "dividimos:claim-token:guest";
  stageLinkAuthHandoff(link);
  emit("SIGNED_IN", "user-a");
  emit("TOKEN_REFRESHED", "user-a");
  expect(sessionStorage.length).toBe(1);
  for (const [event, userId] of [
    ["SIGNED_IN", "user-b"],
    ["SIGNED_IN", "user-a"],
    ["SIGNED_OUT", null],
  ] as const) {
    stageLinkAuthHandoff(link);
    localStorage.setItem(cacheKey, link.linkKey);
    emit(event, userId);
    expect(sessionStorage.length).toBe(0);
    expect(localStorage.getItem(cacheKey)).toBeNull();
  }
  detach();
});

describe("assignment room credential isolation", () => {
  const roomKey = "dividimos.assignment-room.00000000-0000-4000-8000-000000000001";

  it("purges room capabilities on sign-out and signed-in account switches", () => {
    const detach = attachAuthListener(
      () => {},
      () => {},
    );
    localStorage.setItem(roomKey, JSON.stringify({ memberToken: "secret-a" }));
    useAppStore.getState().applyLedgerBootstrap(bootstrapFor("user-a"));

    emit("SIGNED_IN", "user-b");
    expect(localStorage.getItem(roomKey)).toBeNull();

    localStorage.setItem(roomKey, JSON.stringify({ memberToken: "secret-b" }));
    emit("SIGNED_OUT", null);
    expect(localStorage.getItem(roomKey)).toBeNull();
    detach();
  });

  it("keeps an anonymous guest capability through first login and route teardown", () => {
    const detach = attachAuthListener(
      () => {},
      () => {},
    );
    localStorage.setItem(roomKey, JSON.stringify({ memberToken: "guest-secret" }));

    emit("SIGNED_IN", "user-a");
    expect(localStorage.getItem(roomKey)).not.toBeNull();

    detach();
    expect(localStorage.getItem(roomKey)).not.toBeNull();
  });
});

describe("bill draft account isolation", () => {
  it("SIGNED_OUT clears the in-memory draft and archives the account draft", async () => {
    const { useDraftStore } = await import("@/expenses/application/draft-store");
    useDraftStore.getState().reset();
    window.localStorage.clear();
    const detach = attachAuthListener(
      () => {},
      () => {},
    );
    emit("SIGNED_IN", "user-a");
    useAppStore.getState().applyLedgerBootstrap(bootstrapFor("user-a"));
    useDraftStore.getState().setCurrentUser({
      id: "user-a",
      handle: "alice",
      name: "Alice",
      avatarUrl: null,
      isBot: false,
    });
    useDraftStore.getState().createExpense("Churrasco", "itemized");
    useDraftStore.getState().addItem({
      description: "Carne",
      quantity: 1000,
      unitPriceCents: 9000,
      totalPriceCents: 9000,
    });

    emit("SIGNED_OUT", null);

    expect(useDraftStore.getState().expense).toBeNull();
    expect(useDraftStore.getState().items).toHaveLength(0);
    expect(window.localStorage.getItem(`${useDraftStore.persist.getOptions().name}:user-a`)).not.toBeNull();
    detach();
  });

  it("switching A -> B -> A isolates drafts and restores A on return", async () => {
    const { useDraftStore } = await import("@/expenses/application/draft-store");
    useDraftStore.getState().reset();
    window.localStorage.clear();
    const detach = attachAuthListener(
      () => {},
      () => {},
    );
    emit("SIGNED_IN", "user-a");
    useAppStore.getState().applyLedgerBootstrap(bootstrapFor("user-a"));

    useDraftStore.getState().setCurrentUser({
      id: "user-a",
      handle: "alice",
      name: "Alice",
      avatarUrl: null,
      isBot: false,
    });
    useDraftStore.getState().createExpense("Churrasco", "itemized");

    emit("SIGNED_IN", "user-b");
    expect(useDraftStore.getState().expense).toBeNull();
    expect(window.localStorage.getItem(`${useDraftStore.persist.getOptions().name}:user-a`)).not.toBeNull();
    useDraftStore.getState().createExpense("Passeio", "itemized");

    emit("SIGNED_IN", "user-a");
    expect(useDraftStore.getState().expense?.title).toBe("Churrasco");
    detach();
  });

  it("brings the draft back when two tabs heard the sign-out", async () => {
    const { useDraftStore } = await import("@/expenses/application/draft-store");
    const detachFirstTab = attachAuthListener(
      () => {},
      () => {},
    );
    const detachSecondTab = attachAuthListener(
      () => {},
      () => {},
    );
    emit("SIGNED_IN", "user-a");
    useDraftStore.getState().createExpense("Rodízio de pizza", "single_amount");

    emit("SIGNED_OUT", null);
    expect(useDraftStore.getState().expense).toBeNull();
    emit("SIGNED_IN", "user-a");

    expect(useDraftStore.getState().expense?.title).toBe("Rodízio de pizza");
    detachFirstTab();
    detachSecondTab();
  });

  it("keeps the draft when the app reopens before the account finished loading", async () => {
    const { useDraftStore } = await import("@/expenses/application/draft-store");
    const { setDraftOwner } = await import("@/expenses/application/draft-owner");
    useDraftStore.getState().createExpense("Rodízio de pizza", "single_amount");
    setDraftOwner("user-a");
    expect(useAppStore.getState().me).toBeNull();

    const detach = attachAuthListener(
      () => {},
      () => {},
    );
    emit("SIGNED_IN", "user-a");

    expect(useDraftStore.getState().expense?.title).toBe("Rodízio de pizza");
    detach();
  });

  it.each([
    { cached: "user-a", event: "SIGNED_IN", userId: "user-b" },
    { cached: null, event: "SIGNED_OUT", userId: null },
    { cached: "user-a", event: "SIGNED_OUT", userId: null },
  ] as const)(
    "keeps the draft just brought back when $event comes before the account loads, with me $cached",
    async ({ cached, event, userId }) => {
      const { useDraftStore } = await import("@/expenses/application/draft-store");
      const { archiveCurrentDraft, openAccountDraft } = await import("@/expenses/application/draft-owner");
      openAccountDraft("user-b");
      useDraftStore.getState().createExpense("Rodízio de pizza", "single_amount");
      archiveCurrentDraft("user-b");
      useDraftStore.getState().reset();
      useAppStore.setState({ me: cached === null ? null : me(cached) });

      openAccountDraft("user-b");
      const detach = attachAuthListener(
        () => {},
        () => {},
      );
      emit(event, userId);
      openAccountDraft("user-b");

      expect(useDraftStore.getState().expense?.title).toBe("Rodízio de pizza");
      detach();
    },
  );

  it("keeps the draft when SIGNED_IN for the same user arrives before store hydration completes", async () => {
    const { useDraftStore } = await import("@/expenses/application/draft-store");
    const { setDraftOwner } = await import("@/expenses/application/draft-owner");
    useDraftStore.getState().reset();
    window.localStorage.clear();

    useDraftStore.getState().setCurrentUser({
      id: "user-a",
      handle: "alice",
      name: "Alice",
      avatarUrl: null,
      isBot: false,
    });
    useDraftStore.getState().createExpense("Churrasco", "itemized");
    setDraftOwner("user-a");

    useAppStore.setState({ hydrated: false, me: null });

    const detach = attachAuthListener(
      () => {},
      () => {},
    );
    emit("SIGNED_IN", "user-a");

    useAppStore.setState({ hydrated: true, me: me("user-a") });

    await vi.waitFor(() => {
      expect(useDraftStore.getState().expense?.title).toBe("Churrasco");
    });
    expect(window.localStorage.getItem(useDraftStore.persist.getOptions().name!)).not.toBeNull();
    detach();
  });

  it("returns to Supabase at once instead of holding its auth lock until hydration", () => {
    useAppStore.setState({ hydrated: false, me: null });
    const detach = attachAuthListener(
      () => {},
      () => {},
    );

    const returned: unknown = handlers[0]("SIGNED_IN", { user: { id: "user-a" } });

    expect(returned).toBeUndefined();
    detach();
  });

  it("replays a sign-out that raced ahead of hydration after the sign-in it followed", async () => {
    const { useDraftStore } = await import("@/expenses/application/draft-store");
    const { setDraftOwner } = await import("@/expenses/application/draft-owner");
    useDraftStore.getState().reset();
    window.localStorage.clear();
    useDraftStore.getState().setCurrentUser({
      id: "user-a",
      handle: "alice",
      name: "Alice",
      avatarUrl: null,
      isBot: false,
    });
    useDraftStore.getState().createExpense("Churrasco", "itemized");
    setDraftOwner("user-a");
    useAppStore.setState({ hydrated: false, me: null });
    const onSignedOut = vi.fn();
    const detach = attachAuthListener(onSignedOut, () => {});

    emit("SIGNED_IN", "user-a");
    emit("SIGNED_OUT", null);
    expect(onSignedOut).not.toHaveBeenCalled();

    useAppStore.setState({ hydrated: true, me: me("user-a") });

    await vi.waitFor(() => expect(onSignedOut).toHaveBeenCalledOnce());
    expect(useAppStore.getState().me).toBeNull();
    expect(useDraftStore.getState().expense).toBeNull();
    expect(window.localStorage.getItem(`${useDraftStore.persist.getOptions().name}:user-a`)).not.toBeNull();
    expect(rpc).not.toHaveBeenCalled();
    detach();
  });
});

describe("sign-out push detach", () => {
  it("detaches push and forgets native Google and Apple accounts before dropping the session", async () => {
    const order: string[] = [];
    mockDetachPush.mockImplementation(async () => {
      order.push("detach");
    });
    mockForgetGoogle.mockImplementation(async () => {
      order.push("forgetGoogle");
    });
    mockForgetApple.mockImplementation(async () => {
      order.push("forgetApple");
    });
    mockSignOut.mockImplementation(async () => {
      order.push("signOut");
      return { error: null };
    });

    const result = await signOut();

    expect(result).toEqual({ ok: true });
    expect(order).toEqual(["detach", "forgetGoogle", "forgetApple", "signOut"]);
    expect(mockDetachPush).toHaveBeenCalledTimes(1);
    expect(mockForgetGoogle).toHaveBeenCalledTimes(1);
    expect(mockForgetApple).toHaveBeenCalledTimes(1);
    expect(mockSignOut).toHaveBeenCalledTimes(1);
    expect(mockSignOut).toHaveBeenCalledWith({ scope: "local" });
    expect(mockWipeKeystore).not.toHaveBeenCalled();
  });

  it("ignores USER_UPDATED events without resetting or bootstrapping", async () => {
    const onSignedOut = vi.fn();
    const detach = attachAuthListener(onSignedOut, () => {});
    useAppStore.getState().applyLedgerBootstrap(bootstrapFor("user-a"));

    emit("USER_UPDATED", "user-a");

    expect(useAppStore.getState().me?.id).toBe("user-a");
    expect(onSignedOut).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    detach();
  });

  it("drops local push delivery when the session ends elsewhere", async () => {
    const detach = attachAuthListener(
      () => {},
      () => {},
    );
    useAppStore.getState().applyLedgerBootstrap(bootstrapFor("user-a"));

    emit("SIGNED_OUT", null);

    await vi.waitFor(() => {
      expect(mockLocalDetach).toHaveBeenCalledWith("user-a");
    });
    expect(useAppStore.getState().me).toBeNull();
    detach();
  });

  it("detaches push locally on a direct account switch without touching the server", async () => {
    const detach = attachAuthListener(
      () => {},
      () => {},
    );
    useAppStore.getState().applyLedgerBootstrap(bootstrapFor("user-a"));

    emit("SIGNED_IN", "user-b");

    // A's row goes stale at FCM through the local detach; the authenticated
    // server detach must never run as B to remove A's token.
    expect(mockLocalDetach).toHaveBeenCalledWith("user-a");
    expect(mockDetachPush).not.toHaveBeenCalled();
    detach();
  });
});

describe("session caches on sign-out", () => {
  it("SIGNED_OUT drops the session caches and pending sign-in name", () => {
    const detach = attachAuthListener(
      () => {},
      () => {},
    );
    useAppStore.getState().applyLedgerBootstrap(bootstrapFor("user-a"));

    emit("SIGNED_OUT", null);

    expect(mockClearSessionCaches).toHaveBeenCalledTimes(1);
    expect(mockClearPendingSignInName).toHaveBeenCalledTimes(1);
    detach();
  });

  it("keeps the session caches when a different account signs in", () => {
    const detach = attachAuthListener(
      () => {},
      () => {},
    );
    useAppStore.getState().applyLedgerBootstrap(bootstrapFor("user-a"));

    emit("SIGNED_IN", "user-b");

    expect(mockClearSessionCaches).not.toHaveBeenCalled();
    detach();
  });
});

describe("local keys on sign-out", () => {
  it("clears the active projection but retains the account keys when signing out", async () => {
    useAppStore.getState().applyLedgerBootstrap(bootstrapFor("user-a"));
    useKeyStore.getState().setUserId("user-a");
    useKeyStore.getState().setStatus("ready");
    const detach = attachAuthListener(
      () => {},
      () => {},
    );

    await expect(signOut()).resolves.toEqual({ ok: true });

    expect(useKeyStore.getState().status).toBe("unknown");
    expect(useKeyStore.getState().userId).toBeNull();
    expect(useAppStore.getState().me).toBeNull();
    expect(mockCloseKeystore).toHaveBeenCalledWith("user-a");
    expect(mockWipeLedgerCache).toHaveBeenCalledOnce();
    expect(mockWipeKeystore).not.toHaveBeenCalled();
    detach();
  });

  it("completes the sign-out even when closing the former account's keystore fails", async () => {
    mockCloseKeystore.mockRejectedValueOnce(new Error("indexeddb busy"));
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const onSignedOut = vi.fn();
    const detach = attachAuthListener(onSignedOut, () => {}, { userId: "user-a" });

    emit("SIGNED_OUT", null);

    expect(onSignedOut).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().me).toBeNull();
    await vi.waitFor(() => expect(consoleError).toHaveBeenCalled());
    consoleError.mockRestore();
    detach();
  });
});

describe("removeLocalAccountKeys", () => {
  it("signs out locally before erasing only the confirmed account", async () => {
    const signOutFinished = Promise.withResolvers<{ error: null }>();
    mockSignOut.mockReturnValueOnce(signOutFinished.promise);
    const stop = attachAuthListener(
      () => {},
      () => {},
      { userId: "user-a" },
    );
    const pending = removeLocalAccountKeys("user-a");
    await vi.waitFor(() => expect(mockSignOut).toHaveBeenCalledWith({ scope: "local" }));
    expect(mockWipeKeystore).not.toHaveBeenCalled();

    emit("SIGNED_OUT", null);
    signOutFinished.resolve({ error: null });
    await pending;

    expect(mockCloseKeystore).toHaveBeenCalledWith("user-a");
    expect(mockWipeLedgerCache).toHaveBeenCalledOnce();
    expect(mockWipeKeystore).toHaveBeenCalledOnce();
    expect(mockWipeKeystore).toHaveBeenCalledWith("user-a");
    expect(mockDetachPush).not.toHaveBeenCalled();
    stop();
  });

  it("rejects removal for another account", async () => {
    await expect(removeLocalAccountKeys("user-b")).rejects.toMatchObject({ code: "unauthenticated" });
    expect(mockSignOut).not.toHaveBeenCalled();
    expect(mockWipeKeystore).not.toHaveBeenCalled();
  });

  it("does not sign out or erase keys if auth changes while verifying the account", async () => {
    const session = Promise.withResolvers<Awaited<ReturnType<typeof mockGetSession>>>();
    mockGetSession.mockReturnValueOnce(session.promise);
    const stop = attachAuthListener(
      () => {},
      () => {},
      { userId: "user-a" },
    );
    const pending = removeLocalAccountKeys("user-a");

    emit("SIGNED_IN", "user-b");
    session.resolve({ data: { session: authSession("user-a") }, error: null });

    await expect(pending).rejects.toMatchObject({ code: "unauthenticated" });
    expect(mockSignOut).not.toHaveBeenCalled();
    expect(mockWipeKeystore).not.toHaveBeenCalled();
    stop();
  });

  it("leaves keys intact and reports a failed local sign-out", async () => {
    const failure = new Error("sign-out failed");
    mockSignOut.mockResolvedValueOnce({ error: failure });

    await expect(removeLocalAccountKeys("user-a")).rejects.toBe(failure);

    expect(mockWipeKeystore).not.toHaveBeenCalled();
  });

  it("reports a failed key wipe after a successful sign-out", async () => {
    const failure = new Error("indexeddb busy");
    mockWipeKeystore.mockRejectedValueOnce(failure);

    await expect(removeLocalAccountKeys("user-a")).rejects.toBe(failure);

    expect(sessionUserId).toBeNull();
    expect(mockWipeKeystore).toHaveBeenCalledOnce();
    expect(mockWipeKeystore).toHaveBeenCalledWith("user-a");
  });
});

describe("account keys on a changed-user sign-in", () => {
  function queueBootstrapOnce(bootstrap: Promise<LedgerBootstrap>): void {
    vi.mocked(rpc).mockReturnValueOnce(bootstrap as never);
  }

  it("ensures the account keys before bootstrapping", async () => {
    const detach = attachAuthListener(
      () => {},
      () => {},
    );
    useAppStore.getState().applyLedgerBootstrap(bootstrapFor("user-a"));

    const ensured = Promise.withResolvers<void>();
    mockEnsureAccountKeys.mockImplementationOnce(() => ensured.promise);
    const fresh = Promise.withResolvers<LedgerBootstrap>();
    queueBootstrapOnce(fresh.promise);

    emit("SIGNED_IN", "user-b");

    // The keys hold the bootstrap back: nothing reads the server before
    // unlockAccountKeys settles.
    expect(rpc).not.toHaveBeenCalled();

    useKeyStore.getState().setStatus("ready");
    ensured.resolve();
    fresh.resolve(bootstrapFor("user-b"));

    await vi.waitFor(() => expect(useAppStore.getState().me?.id).toBe("user-b"));
    expect(mockEnsureAccountKeys).toHaveBeenCalledWith("user-b");
    expect(mockSyncKeyrings).not.toHaveBeenCalled();
    detach();
  });

  it("still bootstraps when ensuring the keys fails and skips the keyring sync", async () => {
    const onError = vi.fn();
    const detach = attachAuthListener(() => {}, onError);
    useAppStore.getState().applyLedgerBootstrap(bootstrapFor("user-a"));

    mockEnsureAccountKeys.mockRejectedValueOnce(new Error("offline"));
    const fresh = Promise.withResolvers<LedgerBootstrap>();
    queueBootstrapOnce(fresh.promise);

    emit("SIGNED_IN", "user-b");
    fresh.resolve(bootstrapFor("user-b"));

    await vi.waitFor(() => expect(useAppStore.getState().me?.id).toBe("user-b"));
    expect(mockSyncKeyrings).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    detach();
  });
});

describe("local keys on a sign-in", () => {
  it("keeps retained keys on sign-in even when the app store is empty", async () => {
    const detach = attachAuthListener(
      () => {},
      () => {},
    );

    emit("SIGNED_IN", "user-a");

    await vi.waitFor(() => expect(mockEnsureAccountKeys).toHaveBeenCalledWith("user-a"));
    expect(mockCloseKeystore).not.toHaveBeenCalled();
    expect(mockWipeKeystore).not.toHaveBeenCalled();
    detach();
  });

  it("fences an old projection and waits for the cache purge without erasing the former account's keys", async () => {
    const oldProjection = Promise.withResolvers<string>();
    const publish = vi.fn();
    const pending = trackedRead("group:shared", beginRead("group:shared"), () => oldProjection.promise, publish);
    const wiped = Promise.withResolvers<void>();
    mockWipeLedgerCache.mockReturnValueOnce(wiped.promise);
    const detach = attachAuthListener(
      () => {},
      () => {},
    );
    useAppStore.getState().applyLedgerBootstrap(bootstrapFor("user-a"));
    useKeyStore.getState().setUserId("user-a");

    emit("SIGNED_IN", "user-b");
    oldProjection.resolve("A's projection");

    await expect(pending).resolves.toBeNull();
    expect(publish).not.toHaveBeenCalled();
    expect(useKeyStore.getState().userId).toBeNull();
    expect(mockEnsureAccountKeys).not.toHaveBeenCalled();
    expect(mockCloseKeystore).toHaveBeenCalledWith("user-a");
    expect(mockWipeKeystore).not.toHaveBeenCalled();
    wiped.resolve();

    await vi.waitFor(() => expect(mockEnsureAccountKeys).toHaveBeenCalledWith("user-b"));
    detach();
  });

  it("still ensures the new account's keys when closing the former keystore fails", async () => {
    mockCloseKeystore.mockRejectedValueOnce(new Error("indexeddb busy"));
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const detach = attachAuthListener(
      () => {},
      () => {},
      { userId: "user-a" },
    );

    emit("SIGNED_IN", "user-b");

    await vi.waitFor(() => expect(mockEnsureAccountKeys).toHaveBeenCalledWith("user-b"));
    expect(consoleError).toHaveBeenCalled();
    consoleError.mockRestore();
    detach();
  });

  it("does not run a stale bootstrap after a newer account switch during key setup", async () => {
    const firstKeys = Promise.withResolvers<void>();
    const secondKeys = Promise.withResolvers<void>();
    mockEnsureAccountKeys.mockReturnValueOnce(firstKeys.promise).mockReturnValueOnce(secondKeys.promise);
    const detach = attachAuthListener(
      () => {},
      () => {},
    );

    emit("SIGNED_IN", "user-a");
    await vi.waitFor(() => expect(mockEnsureAccountKeys).toHaveBeenCalledWith("user-a"));
    emit("SIGNED_IN", "user-b");
    await vi.waitFor(() => expect(mockEnsureAccountKeys).toHaveBeenCalledWith("user-b"));
    firstKeys.resolve();
    await firstKeys.promise;

    expect(rpc).not.toHaveBeenCalled();
    detach();
    secondKeys.resolve();
  });
});
