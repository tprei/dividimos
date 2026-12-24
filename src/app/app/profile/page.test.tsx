import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { OwnPixStatus } from "@/settlements/domain/pix-key";
import type { Me } from "@/people/domain/person";
import { useAppStore, type AppState } from "@/store/app-store";
import { RequestError } from "@/shared/kernel/request-error";
import type * as PixVaultSyncModule from "@/settlements/application/keep-pix-shared";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

const mockRouterReplace = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    replace: mockRouterReplace,
  }),
}));

const mockSignOut = vi.fn().mockResolvedValue({ error: null });
vi.mock("@/shared/backend/rpc", () => ({
  getSupabase: () => ({
    auth: { signOut: mockSignOut },
  }),
}));
vi.mock("@/shared/backend/session", () => ({
  onAuthGenerationChange: () => () => {},
}));

const { updateProfileMock } = vi.hoisted(() => ({
  updateProfileMock: vi.fn(),
}));
vi.mock("@/account/application/update-profile", () => ({
  updateProfile: updateProfileMock,
}));

const { configureStatusBarMock } = vi.hoisted(() => ({
  configureStatusBarMock: vi.fn(),
}));
vi.mock("@/shared/device/status-bar", () => ({
  configureStatusBar: configureStatusBarMock,
}));

vi.mock("@/account/ui/profile/profile-share-modal", () => ({
  ProfileShareModal: ({
    open,
    onClose,
    handle,
  }: {
    open: boolean;
    onClose: () => void;
    handle: string;
  }) =>
    open ? (
      <div data-testid="share-modal">
        <span>@{handle}</span>
        <button onClick={onClose}>close</button>
      </div>
    ) : null,
}));

const { toastSuccessMock } = vi.hoisted(() => ({
  toastSuccessMock: vi.fn(),
}));
vi.mock("react-hot-toast", () => ({
  default: {
    success: toastSuccessMock,
    error: vi.fn(),
  },
}));

const { saveVaultProfilePixMock } = vi.hoisted(() => ({
  saveVaultProfilePixMock: vi.fn(),
}));

const ownPixOverride = vi.hoisted(() => ({ current: null as OwnPixStatus | null }));
vi.mock("@/settlements/application/keep-pix-shared", async (importOriginal) => {
  const actual = await importOriginal<typeof PixVaultSyncModule>();
  return {
    ...actual,
    saveVaultProfilePix: saveVaultProfilePixMock,
    selectVaultOwnPix: (state: AppState) => ownPixOverride.current ?? actual.selectVaultOwnPix(state),
  };
});

import ProfilePage from "./page";

const userA: Me = {
  id: "u1",
  name: "Ana Costa",
  handle: "anacosta",
  email: "ana@test.com",
  avatarUrl: null,
  isBot: false,
  onboarded: true,
  notificationPreferences: {},
};

const userB: Me = {
  id: "u2",
  name: "Bruno Lima",
  handle: "brunolima",
  email: "bruno@test.com",
  avatarUrl: null,
  isBot: false,
  onboarded: true,
  notificationPreferences: {},
};

const userWithoutPix: Me = {
  id: "u3",
  name: "Carla Dias",
  handle: "carladias",
  email: "carla@test.com",
  avatarUrl: null,
  isBot: false,
  onboarded: true,
  notificationPreferences: {},
};

beforeEach(() => {
  vi.resetAllMocks();
  mockSignOut.mockResolvedValue({ error: null });
  useAppStore.getState().reset();
  ownPixOverride.current = { kind: "ready", type: "email", hint: "a**@test.com" };
  useAppStore.setState({ hydrated: true, me: userA });
  updateProfileMock.mockResolvedValue(userA);
});

describe("ProfilePage history entry", () => {
  it("renders Minhas contas link leading to /app/bills", () => {
    render(<ProfilePage />);

    expect(screen.getByRole("link", { name: /Minhas contas/ })).toHaveAttribute("href", "/app/bills");
  });
});

describe("ProfilePage QR share button", () => {
  it("opens ProfileShareModal when QR button is clicked", async () => {
    const user = userEvent.setup();
    render(<ProfilePage />);

    expect(screen.queryByTestId("share-modal")).not.toBeInTheDocument();

    await user.click(screen.getByLabelText("Compartilhar perfil"));

    const modal = screen.getByTestId("share-modal");
    expect(modal).toBeInTheDocument();
    expect(modal).toHaveTextContent("@anacosta");
  });

  it("closes the modal when onClose is called", async () => {
    const user = userEvent.setup();
    render(<ProfilePage />);

    await user.click(screen.getByLabelText("Compartilhar perfil"));
    expect(screen.getByTestId("share-modal")).toBeInTheDocument();

    await user.click(screen.getByText("close"));
    expect(screen.queryByTestId("share-modal")).not.toBeInTheDocument();
  });
});

describe("ProfilePage loading skeleton", () => {
  it("renders the loading skeleton while me is null", () => {
    useAppStore.setState({ hydrated: true, me: null });
    render(<ProfilePage />);

    expect(screen.getByRole("status", { name: "Carregando" })).toBeInTheDocument();
    expect(screen.queryByText("Ana Costa")).not.toBeInTheDocument();
  });
});

describe("ProfilePage name and handle editing", () => {
  it("opens edit form and saves updated name and handle", async () => {
    const user = userEvent.setup();
    const updatedUser: Me = { ...userA, name: "Ana Silva", handle: "anasilva" };
    updateProfileMock.mockResolvedValueOnce(updatedUser);

    render(<ProfilePage />);

    await user.click(screen.getByLabelText("Editar perfil"));

    const nameInput = screen.getByPlaceholderText("Seu nome");
    const handleInput = screen.getByPlaceholderText("seu_usuario");

    expect(nameInput).toHaveValue("Ana Costa");
    expect(handleInput).toHaveValue("anacosta");

    fireEvent.change(nameInput, { target: { value: "Ana Silva" } });
    fireEvent.change(screen.getByPlaceholderText("seu_usuario"), {
      target: { value: "anasilva" },
    });
    await user.click(screen.getByRole("button", { name: /salvar/i }));
    expect(updateProfileMock).toHaveBeenCalledWith({
      name: "Ana Silva",
      handle: "anasilva",
    });

    await waitFor(() => {
      expect(toastSuccessMock).toHaveBeenCalledWith("Perfil atualizado");
    });
  });

  it("displays inline error when handle is taken", async () => {
    const user = userEvent.setup();
    updateProfileMock.mockRejectedValueOnce(new RequestError("handle_taken"));

    render(<ProfilePage />);

    await user.click(screen.getByLabelText("Editar perfil"));

    const handleInput = screen.getByPlaceholderText("seu_usuario");
    fireEvent.change(handleInput, { target: { value: "alreadytaken" } });

    await user.click(screen.getByRole("button", { name: /salvar/i }));

    expect(
      await screen.findByText("Esse @ já está em uso."),
    ).toBeInTheDocument();
  });
});

describe("ProfilePage Pix key card", () => {
  it("shows the masked hint, type badge, and no copy affordance", () => {
    render(<ProfilePage />);

    expect(screen.getByText("a**@test.com")).toBeInTheDocument();
    expect(screen.getByText("E-mail")).toBeInTheDocument();
    expect(screen.getByText("a**@test.com").closest("button")).toBeNull();
    expect(screen.queryByText("Colar")).not.toBeInTheDocument();
    expect(screen.queryByText("Copiar")).not.toBeInTheDocument();
  });

  it("shows Nenhuma chave cadastrada and Cadastrar chave when no key exists", () => {
    useAppStore.setState({ hydrated: true, me: userWithoutPix });
    ownPixOverride.current = { kind: "missing" };
    render(<ProfilePage />);

    expect(screen.getByText("Nenhuma chave cadastrada")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Cadastrar chave" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("E-mail")).not.toBeInTheDocument();
  });

  it("opens the centered dialog with a seeded type and empty key", async () => {
    const user = userEvent.setup();
    render(<ProfilePage />);

    await user.click(screen.getByRole("button", { name: "Alterar chave" }));

    expect(screen.getByRole("radio", { name: "E-mail" })).toBeChecked();
    expect(screen.getByLabelText("Chave")).toHaveValue("");
  });

  it.each([
    {
      status: { kind: "locked" },
      text: "Desbloqueie sua conta neste aparelho para ver sua chave Pix.",
      action: "Alterar chave",
      disabled: true,
    },
    {
      status: { kind: "invalid" },
      text: "Não deu para abrir sua chave Pix. Cadastre de novo.",
      action: "Cadastrar chave",
      disabled: false,
    },
    {
      status: { kind: "error", code: "unknown" },
      text: "Não deu para carregar sua chave Pix agora.",
      action: "Alterar chave",
      disabled: false,
    },
  ] as const)("shows the copy and button state for $status.kind", ({ status, text, action, disabled }) => {
    ownPixOverride.current = status;
    render(<ProfilePage />);

    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: action }).hasAttribute("disabled")).toBe(disabled);
  });

  it("shows a skeleton row for the Pix key while it loads", () => {
    ownPixOverride.current = { kind: "loading" };
    render(<ProfilePage />);

    expect(screen.getByRole("status", { name: "Carregando sua chave Pix…" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Alterar chave" })).toBeDisabled();
  });

  it("formats digits as a Brazilian phone mask when phone is selected", async () => {
    const user = userEvent.setup();
    render(<ProfilePage />);

    await user.click(screen.getByRole("button", { name: "Alterar chave" }));
    await user.click(screen.getByRole("radio", { name: "Telefone" }));
    await user.type(screen.getByPlaceholderText("(11) 99999-9999"), "11999998888");

    expect(
      await screen.findByDisplayValue("(11) 99999-8888"),
    ).toBeInTheDocument();
  });

  it("submits the phone key with a +55 prefix and shows the success toast", async () => {
    const user = userEvent.setup();
    render(<ProfilePage />);

    await user.click(screen.getByRole("button", { name: "Alterar chave" }));
    await user.click(screen.getByRole("radio", { name: "Telefone" }));
    await user.type(screen.getByPlaceholderText("(11) 99999-9999"), "11999998888");
    await user.click(screen.getByRole("button", { name: "Salvar" }));

    expect(saveVaultProfilePixMock).toHaveBeenCalledWith("u1", { v: 1, type: "phone", key: "+5511999998888" });

    await waitFor(() => {
      expect(toastSuccessMock).toHaveBeenCalledWith("Chave Pix atualizada");
    });
    expect(screen.queryByLabelText("Tipo")).not.toBeInTheDocument();
  });

  it("keeps the dialog open with the typed value when the save fails", async () => {
    const user = userEvent.setup();
    saveVaultProfilePixMock.mockRejectedValueOnce(new RequestError("invalid_argument"));
    render(<ProfilePage />);

    await user.click(screen.getByRole("button", { name: "Alterar chave" }));
    await user.click(screen.getByRole("radio", { name: "CPF" }));
    await user.type(screen.getByLabelText("Chave"), "52998224725");
    await user.click(screen.getByRole("button", { name: "Salvar" }));

    expect(
      await screen.findByRole("alert"),
    ).toHaveTextContent("Alguns dados estão inválidos.");
    expect(screen.getByLabelText("Chave")).toHaveValue("529.982.247-25");
    expect(toastSuccessMock).not.toHaveBeenCalled();
  });
});

describe("ProfilePage identity-keyed state", () => {
  it("discards an in-progress Pix draft when the identity changes", async () => {
    const user = userEvent.setup();
    useAppStore.setState({ hydrated: true, me: userA });
    const { rerender } = render(<ProfilePage />);

    await user.click(screen.getByRole("button", { name: "Alterar chave" }));
    await user.click(screen.getByRole("radio", { name: "Telefone" }));
    await user.type(
      screen.getByPlaceholderText("(11) 99999-9999"),
      "11999998888",
    );
    expect(screen.getByDisplayValue("(11) 99999-8888")).toBeInTheDocument();

    useAppStore.setState({ hydrated: true, me: userB });
    rerender(<ProfilePage />);

    expect(screen.queryByDisplayValue("(11) 99999-8888")).not.toBeInTheDocument();
    expect(
      screen.queryByPlaceholderText("(11) 99999-9999"),
    ).not.toBeInTheDocument();
  });

  it("ignores a save result that resolves after the identity changed", async () => {
    const saveDeferred = deferred<void>();
    saveVaultProfilePixMock.mockImplementation(() => saveDeferred.promise);

    const user = userEvent.setup();
    useAppStore.setState({ hydrated: true, me: userA });
    const { rerender } = render(<ProfilePage />);

    await user.click(screen.getByRole("button", { name: "Alterar chave" }));
    await user.click(screen.getByRole("radio", { name: "Telefone" }));
    await user.type(
      screen.getByPlaceholderText("(11) 99999-9999"),
      "11999998888",
    );
    await user.click(screen.getByRole("button", { name: "Salvar" }));

    expect(saveVaultProfilePixMock).toHaveBeenCalledTimes(1);

    useAppStore.setState({ hydrated: true, me: userB });
    rerender(<ProfilePage />);

    saveDeferred.resolve();
    const { promise: flushed, resolve: flush } = deferred<void>();
    setTimeout(flush, 0);
    await flushed;

    expect(toastSuccessMock).not.toHaveBeenCalled();
  });

  it("signs out and redirects to /auth", async () => {
    const user = userEvent.setup();
    render(<ProfilePage />);

    await user.click(screen.getByRole("button", { name: /sair/i }));

    await waitFor(() => {
      expect(mockSignOut).toHaveBeenCalledTimes(1);
      expect(mockRouterReplace).toHaveBeenCalledWith("/auth");
    });
  });
  it("keeps the profile open and retries after sign out failure", async () => {
    const user = userEvent.setup();
    mockSignOut
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce({ error: null });
    render(<ProfilePage />);

    await user.click(screen.getByRole("button", { name: /sair/i }));
    const retryButton = await screen.findByRole("button", { name: /tentar novamente/i });
    expect(retryButton).not.toBeDisabled();
    await user.click(retryButton);
    await waitFor(() => {
      expect(mockRouterReplace).toHaveBeenCalledWith("/auth");
    });
  });
});

describe("ProfilePage celebration toggle", () => {
  afterEach(() => {
    delete document.documentElement.dataset.celebrate;
    localStorage.removeItem("celebrations");
  });

  it("turns celebrations off on <html> and stores the choice, then restores them", async () => {
    const user = userEvent.setup();
    render(<ProfilePage />);

    const toggle = screen.getByRole("switch", { name: "Animações" });
    expect(toggle).toBeChecked();
    await user.click(toggle);

    expect(toggle).not.toBeChecked();
    expect(document.documentElement.dataset.celebrate).toBe("off");
    expect(localStorage.getItem("celebrations")).toBe("off");

    await user.click(toggle);

    expect(toggle).toBeChecked();
    expect(document.documentElement.dataset.celebrate).toBeUndefined();
    expect(localStorage.getItem("celebrations")).toBeNull();
  });

  it("starts switched off when the stored choice is off", () => {
    localStorage.setItem("celebrations", "off");
    render(<ProfilePage />);

    expect(screen.getByRole("switch", { name: "Animações" })).not.toBeChecked();
  });
});

describe("ProfilePage dark mode toggle", () => {
  afterEach(() => {
    document.documentElement.className = "";
  });

  it("applies the dark class on <html> and stores the choice when switched on", async () => {
    const user = userEvent.setup();
    render(<ProfilePage />);

    const toggle = screen.getByRole("switch", { name: "Modo escuro" });
    expect(toggle).not.toBeChecked();
    await user.click(toggle);

    expect(toggle).toBeChecked();
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(localStorage.getItem("theme")).toBe("dark");
  });

  it("removes the dark class and stores light when switched off", async () => {
    document.documentElement.classList.add("dark");
    localStorage.setItem("theme", "dark");
    const user = userEvent.setup();
    render(<ProfilePage />);

    const toggle = screen.getByRole("switch", { name: "Modo escuro" });
    expect(toggle).toBeChecked();
    await user.click(toggle);

    expect(toggle).not.toBeChecked();
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(localStorage.getItem("theme")).toBe("light");
  });
});
