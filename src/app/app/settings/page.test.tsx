import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import type { NotificationPreferences } from "@/people/domain/notification-preferences";
import type { Me } from "@/people/domain/person";
import type { WebPushPreviewControl } from "@/notifications/ui/use-web-push-preview";
import { PushFailure } from "@/shared/kernel/push-failure";
import { useAppStore } from "@/store/app-store";
import { AccountDeletionOutcomeUnknownError, AccountLocalWipeError, deleteAccount, previewAccountDeletion } from "@/account/application/delete-account";
import type { AccountDeletionResponse } from "@/account/domain/account-deletion";

it("does not sign out when the confirmation is cancelled", async () => {
  useAppStore.setState({ hydrated: true, me: makeMe("user-a") });
  render(<SettingsPage />);
  fireEvent.click(screen.getByRole("button", { name: "Sair da conta" }));
  fireEvent.click(await screen.findByRole("button", { name: "Cancelar" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
  expect(mockSignOut).not.toHaveBeenCalled();
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const mockPushState = {
  permission: "granted" as const,
  isSubscribed: true,
  isLoading: false,
  subscribe: vi.fn(),
  unsubscribe: vi.fn(),
  error: null as PushFailure | null,
  retry: vi.fn(),
};

const mockUseWebPushPreview = vi.fn<() => WebPushPreviewControl>(() => ({
  available: false,
  enabled: false,
  error: null,
  isLoading: false,
  setEnabled: vi.fn(),
}));

const authGenerationState = vi.hoisted(() => ({ generation: 0 }));

const mockRouterReplace = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    replace: mockRouterReplace,
  }),
  useSearchParams: () => new URLSearchParams(),
}));

const mockSignOut = vi.fn().mockResolvedValue({ error: null });

vi.mock("@/account/application/delete-account", () => ({
  deleteAccount: vi.fn(),
  previewAccountDeletion: vi.fn(async () => ({ affectedGroups: [] })),
  AccountLocalWipeError: class AccountLocalWipeError extends Error {},
  AccountDeletionOutcomeUnknownError: class AccountDeletionOutcomeUnknownError extends Error {},
}));
vi.mock("@/shared/backend/rpc", () => ({
  getSupabase: () => ({
    auth: {
      signOut: mockSignOut,
    },
  }),
}));
vi.mock("@/shared/backend/session", () => ({
  onAuthGenerationChange: () => () => {},
  getAuthGeneration: () => authGenerationState.generation,
}));

const { updateProfileMock } = vi.hoisted(() => ({
  updateProfileMock: vi.fn(),
}));
vi.mock("@/account/application/update-profile", () => ({
  updateProfile: updateProfileMock,
}));

const mockToastError = vi.fn();
vi.mock("react-hot-toast", () => ({
  default: {
    error: (msg: string) => mockToastError(msg),
    success: vi.fn(),
  },
}));

vi.mock("@/notifications/ui/use-push-notifications", () => ({
  usePushNotifications: () => mockPushState,
}));

vi.mock("@/notifications/ui/use-web-push-preview", () => ({
  useWebPushPreview: () => mockUseWebPushPreview(),
}));

vi.mock("@/shared/ui/select-field", () => ({
  SelectField: ({
    label,
    value,
    options,
    onChange,
  }: {
    label?: string;
    value: string;
    options: { value: string; label: string }[];
    onChange: (value: string) => void;
  }) => (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  ),
}));

import SettingsPage from "./page";
import { readConfirmationPreferences } from "@/expenses/infrastructure/confirmation-preferences";

function makeMe(id: string, prefs?: NotificationPreferences): Me {
  return {
    id,
    email: `${id}@example.com`,
    handle: id,
    name: id,
    avatarUrl: null,
    isBot: false,
    onboarded: true,
    notificationPreferences: prefs ?? {},
  };
}

function makeServerMerge() {
  return async (input: { notificationPreferences?: NotificationPreferences }) => {
    const current = useAppStore.getState().me;
    const response: Me = {
      ...(current ?? makeMe("user-a")),
      notificationPreferences: {
        ...(current?.notificationPreferences ?? {}),
        ...(input.notificationPreferences ?? {}),
      },
    };
    useAppStore.setState({ me: response });
    return response;
  };
}

describe("SettingsPage", () => {
  beforeEach(() => {
    authGenerationState.generation = 0;
  });

  it("opens the account deletion dialog from the settings trigger", async () => {
    const { useAppStore } = await import("@/store/app-store");
    useAppStore.setState({ hydrated: true, me: makeMe("user-a") });
    render(<SettingsPage />);

    fireEvent.click(screen.getByRole("button", { name: "Excluir sua conta do Dividimos" }));

    expect(await screen.findByText("Excluir sua conta do Dividimos?")).toBeDefined();
    expect(screen.getByText("Essa ação não pode ser desfeita.")).toBeDefined();
    expect(
      screen.getByRole("button", { name: "Excluir minha conta do Dividimos" }),
    ).toBeDisabled();
  });

  it("sends a partially wiped device to the public page with the clean-up notice", async () => {
    vi.mocked(deleteAccount).mockRejectedValueOnce(new AccountLocalWipeError([]));
    useAppStore.setState({ hydrated: true, me: makeMe("user-a") });
    render(<SettingsPage />);

    fireEvent.click(screen.getByRole("button", { name: "Excluir sua conta do Dividimos" }));
    fireEvent.click(await screen.findByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Excluir minha conta do Dividimos" }));

    await waitFor(() => {
      expect(mockRouterReplace).toHaveBeenCalledWith("/excluir-conta?excluida=1&limpeza=parcial");
    });
  });

  it("keeps the retryable Apple revocation error committed to the account", async () => {
    vi.mocked(deleteAccount).mockResolvedValueOnce({
      ok: false,
      code: "apple_revoke_failed",
      retryable: true,
      userId: "user-a",
    });
    useAppStore.setState({ hydrated: true, me: makeMe("user-a") });
    render(<SettingsPage />);

    fireEvent.click(screen.getByRole("button", { name: "Excluir sua conta do Dividimos" }));
    fireEvent.click(await screen.findByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Excluir minha conta do Dividimos" }));

    expect(
      await screen.findByText(
        "Seus dados já foram apagados ou anonimizados. Falta revogar o acesso na Apple. Tente novamente.",
      ),
    ).toBeDefined();
    expect(screen.getByRole("button", { name: "Tentar novamente" })).toBeDefined();
  });

  it("shows the preview's warnings and deletes only after the second confirmation", async () => {
    vi.mocked(previewAccountDeletion).mockResolvedValueOnce({
      affectedGroups: [
        { id: "g-1", name: "Grupo devendo", state: "outstanding" },
        { id: "g-2", name: "Conversa com Ana", state: "unavailable" },
      ],
    });
    vi.mocked(deleteAccount).mockResolvedValueOnce({ ok: true, userId: "user-a" });
    useAppStore.setState({ hydrated: true, me: makeMe("user-a") });
    render(<SettingsPage />);

    fireEvent.click(screen.getByRole("button", { name: "Excluir sua conta do Dividimos" }));
    fireEvent.click(await screen.findByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Excluir minha conta do Dividimos" }));

    expect(await screen.findByRole("link", { name: "Abrir grupo Grupo devendo" })).toBeDefined();
    expect(screen.getByRole("link", { name: "Abrir grupo Conversa com Ana" })).toBeDefined();
    expect(deleteAccount).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Excluir mesmo assim" })).toBeDisabled();

    fireEvent.click(screen.getByRole("checkbox", { name: "Entendi que esses saldos ficam sem acerto pelo app." }));
    fireEvent.click(screen.getByRole("button", { name: "Excluir mesmo assim" }));

    await waitFor(() => expect(mockRouterReplace).toHaveBeenCalledWith("/excluir-conta?excluida=1"));
    expect(deleteAccount).toHaveBeenCalledTimes(1);
    expect(previewAccountDeletion).toHaveBeenCalledWith("user-a");
    expect(deleteAccount).toHaveBeenCalledWith("user-a", expect.any(Function));
  });

  it("deletes without a second step when no group is affected", async () => {
    vi.mocked(deleteAccount).mockResolvedValueOnce({ ok: true, userId: "user-a" });
    useAppStore.setState({ hydrated: true, me: makeMe("user-a") });
    render(<SettingsPage />);

    fireEvent.click(screen.getByRole("button", { name: "Excluir sua conta do Dividimos" }));
    fireEvent.click(await screen.findByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Excluir minha conta do Dividimos" }));

    await waitFor(() => expect(mockRouterReplace).toHaveBeenCalledWith("/excluir-conta?excluida=1"));
    expect(previewAccountDeletion).toHaveBeenCalledWith("user-a");
    expect(deleteAccount).toHaveBeenCalledWith("user-a", expect.any(Function));
  });

  it("never deletes when the preview fails and checks again on retry", async () => {
    vi.mocked(previewAccountDeletion).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    useAppStore.setState({ hydrated: true, me: makeMe("user-a") });
    render(<SettingsPage />);

    fireEvent.click(screen.getByRole("button", { name: "Excluir sua conta do Dividimos" }));
    fireEvent.click(await screen.findByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Excluir minha conta do Dividimos" }));

    expect(await screen.findByText("Não deu para conferir seus grupos agora. Tente novamente.")).toBeDefined();
    expect(deleteAccount).not.toHaveBeenCalled();

    vi.mocked(deleteAccount).mockResolvedValueOnce({ ok: true, userId: "user-a" });
    fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
    await waitFor(() => expect(mockRouterReplace).toHaveBeenCalledWith("/excluir-conta?excluida=1"));
    expect(previewAccountDeletion).toHaveBeenCalledTimes(2);
  });

  it("retries a committed deletion without checking the groups again", async () => {
    vi.mocked(deleteAccount)
      .mockResolvedValueOnce({ ok: false, code: "auth_delete_failed", retryable: true, userId: "user-a" })
      .mockResolvedValueOnce({ ok: true, userId: "user-a" });
    useAppStore.setState({ hydrated: true, me: makeMe("user-a") });
    render(<SettingsPage />);

    fireEvent.click(screen.getByRole("button", { name: "Excluir sua conta do Dividimos" }));
    fireEvent.click(await screen.findByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Excluir minha conta do Dividimos" }));
    fireEvent.click(await screen.findByRole("button", { name: "Tentar novamente" }));

    await waitFor(() => expect(mockRouterReplace).toHaveBeenCalledWith("/excluir-conta?excluida=1"));
    expect(previewAccountDeletion).toHaveBeenCalledTimes(1);
    expect(deleteAccount).toHaveBeenCalledTimes(2);
  });

  it("repeats an unknown outcome without checking the groups again", async () => {
    vi.mocked(deleteAccount)
      .mockRejectedValueOnce(new AccountDeletionOutcomeUnknownError())
      .mockResolvedValueOnce({ ok: true, userId: "user-a" });
    useAppStore.setState({ hydrated: true, me: makeMe("user-a") });
    render(<SettingsPage />);

    fireEvent.click(screen.getByRole("button", { name: "Excluir sua conta do Dividimos" }));
    fireEvent.click(await screen.findByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Excluir minha conta do Dividimos" }));

    expect(await screen.findByText("Não sabemos se sua conta foi excluída. Tente de novo.")).toBeDefined();
    expect(screen.queryByText("Excluindo sua conta…")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
    await waitFor(() => expect(mockRouterReplace).toHaveBeenCalledWith("/excluir-conta?excluida=1"));
    expect(previewAccountDeletion).toHaveBeenCalledTimes(1);
    expect(deleteAccount).toHaveBeenCalledTimes(2);
  });

  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.getState().reset();
  });

  it("starts the confirmation over when the owner switches mid-dialog", async () => {
    vi.mocked(previewAccountDeletion).mockResolvedValueOnce({
      affectedGroups: [{ id: "g-1", name: "Grupo devendo", state: "outstanding" }],
    });
    useAppStore.setState({ hydrated: true, me: makeMe("user-a") });
    render(<SettingsPage />);

    fireEvent.click(screen.getByRole("button", { name: "Excluir sua conta do Dividimos" }));
    fireEvent.click(await screen.findByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Excluir minha conta do Dividimos" }));

    expect(await screen.findByRole("link", { name: "Abrir grupo Grupo devendo" })).toBeDefined();
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Entendi que esses saldos ficam sem acerto pelo app." }),
    );
    expect(screen.getByRole("button", { name: "Excluir mesmo assim" })).toBeEnabled();

    authGenerationState.generation += 1;
    useAppStore.setState({ me: makeMe("user-b") });
    await waitFor(() =>
      expect(screen.queryByRole("link", { name: "Abrir grupo Grupo devendo" })).toBeNull(),
    );

    // The confirmations given for A are gone; B confirms from scratch.
    expect(screen.getByRole("button", { name: "Excluir minha conta do Dividimos" })).toBeDisabled();

    vi.mocked(previewAccountDeletion).mockResolvedValueOnce({ affectedGroups: [] });
    vi.mocked(deleteAccount).mockResolvedValueOnce({ ok: true, userId: "user-b" });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Excluir minha conta do Dividimos" }));

    await waitFor(() => expect(previewAccountDeletion).toHaveBeenCalledWith("user-b"));
    await waitFor(() => expect(mockRouterReplace).toHaveBeenCalledWith("/excluir-conta?excluida=1"));
  });

  it("erases only the confirmed owner and never routes B's screen", async () => {
    const flight = deferred<AccountDeletionResponse>();
    vi.mocked(deleteAccount).mockReturnValueOnce(flight.promise);
    useAppStore.setState({ hydrated: true, me: makeMe("user-a") });
    render(<SettingsPage />);

    fireEvent.click(screen.getByRole("button", { name: "Excluir sua conta do Dividimos" }));
    fireEvent.click(await screen.findByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Excluir minha conta do Dividimos" }));
    await waitFor(() => expect(deleteAccount).toHaveBeenCalledWith("user-a", expect.any(Function)));

    // B takes over while A's deletion is still in flight.
    authGenerationState.generation += 1;
    useAppStore.setState({ me: makeMe("user-b") });
    flight.resolve({ ok: true, userId: "user-a" });
    await act(async () => {});

    expect(mockRouterReplace).not.toHaveBeenCalledWith("/excluir-conta?excluida=1");
  });

  it("logs a partial wipe it no longer owns instead of routing B", async () => {
    const flight = deferred<never>();
    vi.mocked(deleteAccount).mockReturnValueOnce(flight.promise);
    useAppStore.setState({ hydrated: true, me: makeMe("user-a") });
    render(<SettingsPage />);

    fireEvent.click(screen.getByRole("button", { name: "Excluir sua conta do Dividimos" }));
    fireEvent.click(await screen.findByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Excluir minha conta do Dividimos" }));
    await waitFor(() => expect(deleteAccount).toHaveBeenCalled());

    authGenerationState.generation += 1;
    useAppStore.setState({ me: makeMe("user-b") });
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    flight.reject(new AccountLocalWipeError([]));
    await act(async () => {});

    expect(mockRouterReplace).not.toHaveBeenCalledWith("/excluir-conta?excluida=1&limpeza=parcial");
    expect(consoleError).toHaveBeenCalledOnce();
    consoleError.mockRestore();
  });

  it("drops the group check when the owner switches while it runs", async () => {
    const preview = deferred<{ affectedGroups: [] }>();
    vi.mocked(previewAccountDeletion).mockReturnValueOnce(preview.promise);
    useAppStore.setState({ hydrated: true, me: makeMe("user-a") });
    render(<SettingsPage />);

    fireEvent.click(screen.getByRole("button", { name: "Excluir sua conta do Dividimos" }));
    fireEvent.click(await screen.findByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Excluir minha conta do Dividimos" }));
    await waitFor(() => expect(previewAccountDeletion).toHaveBeenCalledWith("user-a"));

    authGenerationState.generation += 1;
    useAppStore.setState({ me: makeMe("user-b") });
    preview.resolve({ affectedGroups: [] });
    await act(async () => {});

    expect(deleteAccount).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Excluir minha conta do Dividimos" })).toBeDisabled();
  });

  it("renders skeleton when me is null", () => {
    useAppStore.setState({ hydrated: true, me: null });
    render(<SettingsPage />);

    expect(screen.queryByText("Configurações")).not.toBeInTheDocument();
    expect(screen.getAllByRole("status", { name: "Carregando" }).length).toBeGreaterThan(0);
  });

  it("renders notification preference switches seeded from me", () => {
    useAppStore.setState({
      hydrated: true,
      me: makeMe("user-a", { expenses: true, settlements: false }),
    });
    render(<SettingsPage />);

    expect(screen.getByText("Configurações")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Contas" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("switch", { name: "Pagamentos" })).toHaveAttribute("aria-checked", "false");
  });
});

describe("SettingsPage confirmations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    useAppStore.getState().reset();
  });

  it("persists turning off the void-settlement confirmation for the signed-in user", () => {
    useAppStore.setState({ hydrated: true, me: makeMe("user-a") });
    render(<SettingsPage />);

    const toggle = screen.getByRole("switch", { name: "Confirmar antes de desfazer um pagamento" });
    expect(toggle).toHaveAttribute("aria-checked", "true");

    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute("aria-checked", "false");
    expect(readConfirmationPreferences("user-a").confirmVoidSettlement).toBe(false);
    expect(readConfirmationPreferences("user-b").confirmVoidSettlement).toBe(true);
  });

  it("persists the remembered scan-import answer and lets the user go back to asking", () => {
    useAppStore.setState({ hydrated: true, me: makeMe("user-a") });
    render(<SettingsPage />);

    const select = screen.getByRole("combobox", { name: "Nota escaneada com rascunho aberto" });
    expect(select).toHaveValue("ask");

    fireEvent.change(select, { target: { value: "replace" } });
    expect(select).toHaveValue("replace");
    expect(readConfirmationPreferences("user-a").scanDraftChoice).toBe("replace");

    fireEvent.change(select, { target: { value: "ask" } });
    expect(readConfirmationPreferences("user-a").scanDraftChoice).toBe("ask");
  });
});

describe("SettingsPage notification deltas", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.getState().reset();
    updateProfileMock.mockImplementation(makeServerMerge());
  });

  it("sends a single-key delta, never the whole preference object", async () => {
    useAppStore.setState({
      hydrated: true,
      me: makeMe("user-a", { expenses: true, settlements: false }),
    });
    render(<SettingsPage />);

    fireEvent.click(screen.getByRole("switch", { name: "Contas" }));

    await waitFor(() => {
      expect(updateProfileMock).toHaveBeenCalledTimes(1);
    });
    expect(updateProfileMock).toHaveBeenCalledWith({
      notificationPreferences: { expenses: false },
    });
    expect(useAppStore.getState().me?.notificationPreferences?.expenses).toBe(false);
    expect(screen.getByRole("switch", { name: "Contas" })).toHaveAttribute("aria-checked", "false");
  });

  it("sends two single-key deltas for different categories and neither clobbers the other", async () => {
    const firstDeferred = deferred<Me>();
    updateProfileMock.mockImplementationOnce(() => firstDeferred.promise);
    updateProfileMock.mockImplementation(makeServerMerge());

    useAppStore.setState({ hydrated: true, me: makeMe("user-a") });
    render(<SettingsPage />);

    fireEvent.click(screen.getByRole("switch", { name: "Mensagens" }));
    fireEvent.click(screen.getByRole("switch", { name: "Lembretes" }));

    await waitFor(() => {
      expect(updateProfileMock).toHaveBeenCalledTimes(2);
    });
    expect(updateProfileMock.mock.calls[0][0]).toEqual({
      notificationPreferences: { messages: false },
    });
    expect(updateProfileMock.mock.calls[1][0]).toEqual({
      notificationPreferences: { nudges: false },
    });
    expect(useAppStore.getState().me?.notificationPreferences).toMatchObject({
      messages: false,
      nudges: false,
    });

    firstDeferred.resolve(makeMe("user-a", { messages: false }));
    await waitFor(() => {
      expect(useAppStore.getState().me?.notificationPreferences).toMatchObject({
        messages: false,
        nudges: false,
      });
    });
  });

  it("sends a repeated toggle only after the in-flight request settles", async () => {
    const firstDeferred = deferred<Me>();
    updateProfileMock.mockImplementationOnce(() => firstDeferred.promise);
    updateProfileMock.mockImplementation(makeServerMerge());

    useAppStore.setState({ hydrated: true, me: makeMe("user-a") });
    render(<SettingsPage />);

    fireEvent.click(screen.getByRole("switch", { name: "Contas" }));
    await waitFor(() => {
      expect(updateProfileMock).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole("switch", { name: "Contas" }));
    expect(useAppStore.getState().me?.notificationPreferences?.expenses).toBe(true);

    firstDeferred.resolve(makeMe("user-a", { expenses: false }));
    await waitFor(() => {
      expect(updateProfileMock).toHaveBeenCalledTimes(2);
    });
    expect(updateProfileMock.mock.calls[1][0]).toEqual({
      notificationPreferences: { expenses: true },
    });
    await waitFor(() => {
      expect(useAppStore.getState().me?.notificationPreferences?.expenses).toBe(true);
    });
  });

  it("restores only the toggled key and shows a toast when the save fails", async () => {
    updateProfileMock.mockRejectedValueOnce(new Error("Network error"));

    useAppStore.setState({
      hydrated: true,
      me: makeMe("user-a", { expenses: true, settlements: false }),
    });
    render(<SettingsPage />);

    fireEvent.click(screen.getByRole("switch", { name: "Contas" }));

    await waitFor(() => {
      expect(mockToastError).toHaveBeenCalled();
    });

    expect(useAppStore.getState().me?.notificationPreferences?.expenses).toBe(true);
    expect(useAppStore.getState().me?.notificationPreferences?.settlements).toBe(false);
    expect(screen.getByRole("switch", { name: "Contas" })).toHaveAttribute("aria-checked", "true");
  });

  it("keeps a newer optimistic value when a superseded request fails", async () => {
    const firstDeferred = deferred<Me>();
    updateProfileMock.mockImplementationOnce(() => firstDeferred.promise);

    useAppStore.setState({ hydrated: true, me: makeMe("user-a") });
    render(<SettingsPage />);

    fireEvent.click(screen.getByRole("switch", { name: "Contas" }));
    await waitFor(() => {
      expect(updateProfileMock).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole("switch", { name: "Contas" }));

    firstDeferred.reject(new Error("Network error"));
    await waitFor(() => {
      expect(updateProfileMock).toHaveBeenCalledTimes(2);
    });
    expect(mockToastError).not.toHaveBeenCalled();
    expect(updateProfileMock.mock.calls[1][0]).toEqual({
      notificationPreferences: { expenses: true },
    });
    await waitFor(() => {
      expect(useAppStore.getState().me?.notificationPreferences?.expenses).toBe(true);
    });
  });

  it("keeps the rollback when the latest of several rapid toggles fails", async () => {
    const firstDeferred = deferred<Me>();
    updateProfileMock.mockImplementationOnce(() => firstDeferred.promise);
    updateProfileMock.mockRejectedValueOnce(new Error("Network error"));

    useAppStore.setState({ hydrated: true, me: makeMe("user-a") });
    render(<SettingsPage />);

    fireEvent.click(screen.getByRole("switch", { name: "Contas" }));
    await waitFor(() => {
      expect(updateProfileMock).toHaveBeenCalledTimes(1);
    });
    fireEvent.click(screen.getByRole("switch", { name: "Contas" }));
    fireEvent.click(screen.getByRole("switch", { name: "Contas" }));
    expect(useAppStore.getState().me?.notificationPreferences?.expenses).toBe(false);

    firstDeferred.resolve(makeMe("user-a", { expenses: false }));
    await waitFor(() => {
      expect(mockToastError).toHaveBeenCalled();
    });
    expect(updateProfileMock).toHaveBeenCalledTimes(2);
    expect(useAppStore.getState().me?.notificationPreferences?.expenses).toBe(true);
    expect(screen.getByRole("switch", { name: "Contas" })).toHaveAttribute("aria-checked", "true");
  });
});

describe("SettingsPage browser notification previews", () => {
  const label = "Mostrar nome do grupo nas notificações deste navegador";
  const disclosure = "O nome do grupo pode aparecer na tela bloqueada.";
  const setEnabled = vi.fn<WebPushPreviewControl["setEnabled"]>().mockResolvedValue(undefined);
  const preview: WebPushPreviewControl = {
    available: true,
    enabled: false,
    error: null,
    isLoading: false,
    setEnabled,
  };

  beforeEach(() => {
    setEnabled.mockClear();
    useAppStore.setState({ hydrated: true, me: makeMe("user-a") });
  });

  it.each([
    { available: false, isSubscribed: true },
    { available: true, isSubscribed: false },
  ])("hides the preview switch when available=$available and subscribed=$isSubscribed", ({
    available,
    isSubscribed,
  }) => {
    mockUseWebPushPreview.mockReturnValueOnce({ ...preview, available });
    const previousSubscription = mockPushState.isSubscribed;
    mockPushState.isSubscribed = isSubscribed;
    try {
      render(<SettingsPage />);

      expect(screen.queryByRole("switch", { name: label })).not.toBeInTheDocument();
      expect(screen.queryByText(disclosure)).not.toBeInTheDocument();
    } finally {
      mockPushState.isSubscribed = previousSubscription;
    }
  });

  it("starts off with a lock-screen disclosure and asks the hook to change the choice", () => {
    mockUseWebPushPreview.mockReturnValueOnce(preview);
    const { rerender } = render(<SettingsPage />);

    const toggle = screen.getByRole("switch", { name: label });
    expect(toggle).not.toBeChecked();
    expect(toggle).toHaveAccessibleDescription(disclosure);
    fireEvent.click(toggle);

    mockUseWebPushPreview.mockReturnValueOnce({ ...preview, enabled: true });
    rerender(<SettingsPage />);
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);
    expect(setEnabled.mock.calls).toEqual([[true], [false]]);
  });

  it.each([
    ["denied", "As notificações estão bloqueadas nas configurações do navegador."],
    ["config", "Permita notificações no navegador para mostrar o nome do grupo."],
    ["worker", "Não deu para salvar essa opção. Tente de novo."],
  ] as const)("shows the %s error beside the switch", (code, message) => {
    mockUseWebPushPreview.mockReturnValueOnce({ ...preview, error: new PushFailure(code) });
    render(<SettingsPage />);

    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(screen.getByRole("switch", { name: label })).toHaveAccessibleDescription(
      `${disclosure} ${message}`,
    );
  });

  it("keeps the disclosure visible but prevents further changes while saving", () => {
    mockUseWebPushPreview.mockReturnValueOnce({ ...preview, isLoading: true });
    render(<SettingsPage />);

    const toggle = screen.getByRole("switch", { name: label });
    expect(toggle).toHaveAttribute("aria-disabled", "true");
    expect(toggle).toHaveAccessibleDescription(disclosure);
    expect(screen.getByText("Salvando...")).toBeInTheDocument();
    fireEvent.click(toggle);
    expect(setEnabled).not.toHaveBeenCalled();
  });

  it("keeps the push retry pending until the re-check settles", async () => {
    const recheck = Promise.withResolvers<void>();
    mockPushState.error = new PushFailure("native");
    mockPushState.retry.mockReturnValueOnce(recheck.promise);
    try {
      render(<SettingsPage />);

      fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));

      expect(screen.getByRole("button", { name: "Tentando novamente…" })).toBeDisabled();
      recheck.resolve();
      expect(await screen.findByRole("button", { name: "Tentar novamente" })).toBeEnabled();
    } finally {
      mockPushState.error = null;
    }
  });
});

describe("SettingsPage account", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.getState().reset();
  });

  it("says which category is saving until the write lands", async () => {
    const pending = deferred<Me>();
    updateProfileMock.mockImplementationOnce(() => pending.promise);

    useAppStore.setState({ hydrated: true, me: makeMe("user-a") });
    render(<SettingsPage />);

    fireEvent.click(screen.getByRole("switch", { name: "Contas" }));

    await waitFor(() => {
      expect(screen.getByText("Salvando...")).toBeInTheDocument();
    });
    // Only the toggled row reports work in flight.
    expect(screen.getAllByText("Salvando...")).toHaveLength(1);

    pending.resolve(makeMe("user-a", { expenses: false }));
    await waitFor(() => {
      expect(screen.queryByText("Salvando...")).not.toBeInTheDocument();
    });
  });

  it("offers a retry on the row whose save failed", async () => {
    updateProfileMock.mockRejectedValueOnce(new Error("offline"));
    updateProfileMock.mockImplementation(makeServerMerge());

    useAppStore.setState({ hydrated: true, me: makeMe("user-a") });
    render(<SettingsPage />);

    fireEvent.click(screen.getByRole("switch", { name: "Contas" }));

    const retry = await screen.findByRole("button", {
      name: "Não salvou. Tentar novamente",
    });
    // The failed category reverted, so the switch shows the old value again.
    expect(screen.getByRole("switch", { name: "Contas" })).toHaveAttribute("aria-checked", "true");

    fireEvent.click(retry);

    await waitFor(() => {
      expect(updateProfileMock).toHaveBeenCalledTimes(2);
    });
    expect(updateProfileMock.mock.calls[1][0]).toEqual({
      notificationPreferences: { expenses: false },
    });
    await waitFor(() => {
      expect(
        screen.queryByRole("button", { name: "Não salvou. Tentar novamente" }),
      ).not.toBeInTheDocument();
    });
  });

  it("handles sign out by signing out, resetting store, and redirecting", async () => {
    useAppStore.setState({ hydrated: true, me: makeMe("user-a") });
    render(<SettingsPage />);

    fireEvent.click(screen.getByRole("button", { name: "Sair da conta" }));
    fireEvent.click(await screen.findByRole("button", { name: "Sair" }));

    await waitFor(() => {
      expect(mockSignOut).toHaveBeenCalledTimes(1);
      expect(mockRouterReplace).toHaveBeenCalledWith("/auth");
    });
  });
  it("keeps the settings screen and retries after sign out failure", async () => {
    const user = makeMe("user-a");
    useAppStore.setState({ hydrated: true, me: user });
    mockSignOut
      .mockResolvedValueOnce({ error: new Error("denied") })
      .mockResolvedValueOnce({ error: null });
    render(<SettingsPage />);

    fireEvent.click(screen.getByRole("button", { name: "Sair da conta" }));
    fireEvent.click(await screen.findByRole("button", { name: "Sair" }));
    const retryButton = await screen.findByRole("button", { name: /tentar novamente/i });
    await waitFor(() => expect(retryButton).not.toBeDisabled());
    fireEvent.click(retryButton);
    await waitFor(() => {
      expect(mockRouterReplace).toHaveBeenCalledWith("/auth");
    });
  });

  it("remounts on user change and seeds from new user preferences", () => {
    useAppStore.setState({
      hydrated: true,
      me: makeMe("user-a", { expenses: false }),
    });
    const { rerender } = render(<SettingsPage />);
    expect(screen.getByRole("switch", { name: "Contas" })).toHaveAttribute("aria-checked", "false");

    useAppStore.setState({
      hydrated: true,
      me: makeMe("user-b", { expenses: true }),
    });
    rerender(<SettingsPage />);
    expect(screen.getByRole("switch", { name: "Contas" })).toHaveAttribute("aria-checked", "true");
  });
});
