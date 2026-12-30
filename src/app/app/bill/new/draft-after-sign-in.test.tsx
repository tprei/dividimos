import { render, screen, waitFor, type RenderResult } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { signOut } from "@/account/application/sign-in-listener";
import { useDraftStore } from "@/expenses/application/draft-store";
import "@/expenses/ui/wizard/type-step";
import type { LedgerBootstrap } from "@/groups/domain/group";
import type { Me } from "@/people/domain/person";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { me as alice } from "@/test/store-fixtures";
import { AppShell } from "@/shell/ui/frame/app-shell";
import NewBillPage from "./page";

type AuthEvent = "INITIAL_SESSION" | "SIGNED_IN" | "SIGNED_OUT";
type AuthSession = { user: { id: string } } | null;
type AuthHandler = (event: AuthEvent, session: AuthSession) => void;

const mocks = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() },
  search: new URLSearchParams(),
  createExpenseWithGroup: vi.fn(),
  bootstrap: vi.fn(),
  auth: { userId: null as string | null, handlers: new Set<unknown>() },
}));

const authSession = (): AuthSession => (mocks.auth.userId === null ? null : { user: { id: mocks.auth.userId } });

function changeSession(event: AuthEvent, userId: string | null) {
  mocks.auth.userId = userId;
  for (const handler of [...mocks.auth.handlers]) (handler as AuthHandler)(event, authSession());
}

vi.mock("next/navigation", () => ({
  useRouter: () => mocks.router,
  usePathname: () => "/app/bill/new",
  useSearchParams: () => mocks.search,
}));
vi.mock("@/shared/backend/rpc", () => ({
  rpc: vi.fn((name: string) => {
    if (name === "bootstrap_ledger") return mocks.bootstrap();
    return name === "get_user_blocks" ? Promise.resolve([]) : new Promise(() => {});
  }),
  rpcVoid: vi.fn(async () => undefined),
  getSupabase: () => ({
    auth: {
      getSession: async () => ({ data: { session: authSession() }, error: null }),
      signOut: async () => {
        changeSession("SIGNED_OUT", null);
        return { error: null };
      },
      onAuthStateChange: (handler: AuthHandler) => {
        mocks.auth.handlers.add(handler);
        queueMicrotask(() => handler("INITIAL_SESSION", authSession()));
        return { data: { subscription: { unsubscribe: () => mocks.auth.handlers.delete(handler) } } };
      },
    },
  }),
}));
vi.mock("@/account/application/live-updates", () => ({ startLiveUpdates: () => () => undefined }));
vi.mock("@/keys/application/unlock-account", () => ({
  settleAccountKeys: vi.fn(async () => undefined),
  unlockAccountKeys: vi.fn(async () => undefined),
}));
vi.mock("@/notifications/application/turn-off-push", () => ({
  detachPushForSignOut: vi.fn(async () => undefined),
  detachLocalPushForSignOut: vi.fn(async () => undefined),
}));
vi.mock("@/expenses/application/create-expense-with-group", () => ({
  createExpenseWithGroup: mocks.createExpenseWithGroup,
}));

const openWizard = () =>
  render(
    <AppShell>
      <NewBillPage />
    </AppShell>,
  );
const button = (name: string | RegExp) => screen.getByRole("button", { name });

/** /auth has no listener, so nobody in the app hears this SIGNED_IN. */
function signInOnAuthPage(account: Me) {
  const bootstrap: LedgerBootstrap = { me: account, groups: [], serverTime: "2026-12-26T12:00:00.000Z" };
  mocks.bootstrap.mockResolvedValue(bootstrap);
  changeSession("SIGNED_IN", account.id);
}

async function leaveAccount(app: RenderResult) {
  expect(await signOut()).toEqual({ ok: true });
  expect(mocks.router.replace).toHaveBeenCalledWith("/auth");
  app.unmount();
  expect(mocks.auth.handlers.size).toBe(0);
}

async function answerWhat(user: UserEvent, title: string, amount: string) {
  await user.type(await screen.findByRole("textbox", { name: "Nome da conta" }), title);
  await user.type(screen.getByRole("textbox", { name: "Valor total" }), amount);
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  localStorage.setItem(`dividimos_tour_completed_${alice.id}`, "true");
  mocks.auth.userId = null;
  mocks.auth.handlers.clear();
  useDraftStore.getState().reset();
  useAppStore.getState().reset();
});

describe("a draft left by someone who signs out", () => {
  it("is there when they sign in again", async () => {
    const user = userEvent.setup();
    signInOnAuthPage(alice);
    const before = openWizard();
    await answerWhat(user, "Feijoada da firma", "202,03");
    await leaveAccount(before);

    signInOnAuthPage(alice);
    openWizard();

    expect(await screen.findByRole("textbox", { name: "Nome da conta" })).toHaveValue("");
    expect(screen.getByRole("status", { name: "Rascunho Feijoada da firma" })).toHaveTextContent(/R\$\s202,03/);
  });

  it("is sent again as the same bill when its answer had been lost", async () => {
    const user = userEvent.setup();
    mocks.createExpenseWithGroup.mockRejectedValueOnce(new RequestError("network"));
    signInOnAuthPage(alice);
    const before = openWizard();
    await answerWhat(user, "Feijoada da firma", "202,03");
    await user.click(button("OK"));
    await user.type(await screen.findByRole("textbox", { name: "Adicionar pessoas" }), "Zeca");
    await user.click(button("Adicionar Zeca como convidado"));
    await user.click(button("Continuar com Zeca"));
    await user.click(button("Salvar conta"));
    await waitFor(() => expect(button("Salvar conta")).toBeEnabled());
    await leaveAccount(before);

    mocks.createExpenseWithGroup.mockResolvedValueOnce({ expenseId: "exp-1", eventId: 1 });
    signInOnAuthPage(alice);
    openWizard();
    await user.click(await screen.findByRole("button", { name: "Salvar conta" }));

    await waitFor(() => expect(mocks.createExpenseWithGroup).toHaveBeenCalledTimes(2));
    const [[first], [second]] = mocks.createExpenseWithGroup.mock.calls;
    expect(second).toEqual(first);
    expect(second.header.totalCents).toBe(20203);
  });
});
