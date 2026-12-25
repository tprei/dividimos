import React from "react";
import { Capacitor } from "@capacitor/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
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

const { updateProfileMock } = vi.hoisted(() => ({
  updateProfileMock: vi.fn(),
}));
vi.mock("@/account/application/update-profile", () => ({
  updateProfile: updateProfileMock,
}));

const { findPersonMock } = vi.hoisted(() => ({ findPersonMock: vi.fn() }));
vi.mock("@/groups/application/find-person", () => ({ findPersonByHandle: findPersonMock }));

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
  findPersonMock.mockResolvedValue(null);
  updateProfileMock.mockImplementation(async (edit: Partial<Me>) => {
    const current = useAppStore.getState().me;
    if (current !== null) useAppStore.setState({ me: { ...current, ...edit } });
  });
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
  async function startEditing() {
    const user = userEvent.setup();
    render(<ProfilePage />);
    await user.click(screen.getByRole("button", { name: "Editar perfil" }));
    return {
      user,
      name: screen.getByRole("textbox", { name: "Nome" }),
      handle: screen.getByRole("textbox", { name: "Handle" }),
    };
  }

  it("saves the name when the person leaves the field, never while typing", async () => {
    const { user, name } = await startEditing();
    await user.clear(name);
    await user.type(name, "Ana Silva ");
    expect(updateProfileMock).not.toHaveBeenCalled();

    await user.tab();
    expect(updateProfileMock).toHaveBeenCalledExactlyOnceWith({ name: "Ana Silva" });
    expect(await screen.findByText("Salvo")).toBeInTheDocument();
  });

  it("puts the name back instead of sending an empty one", async () => {
    const { user, name } = await startEditing();
    await user.clear(name);
    await user.tab();

    expect(name).toHaveValue("Ana Costa");
    expect(updateProfileMock).not.toHaveBeenCalled();
  });

  it("sends a handle only after finding out it is free", async () => {
    const lookup = Promise.withResolvers<null>();
    findPersonMock.mockReturnValue(lookup.promise);
    const { user, handle } = await startEditing();
    await user.clear(handle);
    await user.type(handle, "anasilva{Enter}");
    expect(updateProfileMock).not.toHaveBeenCalled();

    lookup.resolve(null);
    await waitFor(() => expect(updateProfileMock).toHaveBeenCalledExactlyOnceWith({ handle: "anasilva" }));
  });

  it("keeps a taken handle on screen and stays open until it is solved", async () => {
    findPersonMock.mockResolvedValue({ ...userB, handle: "brunolima" });
    const { user, handle } = await startEditing();
    await user.clear(handle);
    await user.type(handle, "brunolima");
    await user.click(screen.getByRole("button", { name: "Pronto" }));

    expect(await screen.findByText("Esse @ já está em uso.")).toBeInTheDocument();
    expect(handle).toHaveValue("brunolima");
    expect(updateProfileMock).not.toHaveBeenCalled();
  });

  it("checks the handle again when the first check failed, saying so meanwhile", async () => {
    const second = Promise.withResolvers<null>();
    findPersonMock.mockRejectedValueOnce(new RequestError("network")).mockReturnValueOnce(second.promise);
    const { user, handle } = await startEditing();
    await user.clear(handle);
    await user.type(handle, "anasilva{Enter}");
    await user.click(await screen.findByRole("button", { name: "Tentar de novo" }));

    expect(screen.getByText("Verificando…")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Tentar de novo" })).not.toBeInTheDocument();
    second.resolve(null);
    await waitFor(() => expect(updateProfileMock).toHaveBeenCalledExactlyOnceWith({ handle: "anasilva" }));
  });

  it("never sends a handle that is too short", async () => {
    const { user, handle } = await startEditing();
    await user.clear(handle);
    await user.type(handle, "an{Enter}");

    expect(screen.getByRole("alert")).toHaveTextContent("3 a 30 caracteres: letras, números e sublinhados.");
    expect(findPersonMock).not.toHaveBeenCalled();
    expect(updateProfileMock).not.toHaveBeenCalled();
  });

  it("closes only after the last change is saved, and keeps it for another try if it is not", async () => {
    const landing = Promise.withResolvers<void>();
    updateProfileMock.mockReturnValueOnce(landing.promise);
    const { user, name } = await startEditing();
    await user.clear(name);
    await user.type(name, "Ana Silva");
    await user.click(screen.getByRole("button", { name: "Pronto" }));
    expect(screen.getByRole("button", { name: "Salvando…" })).toBeDisabled();

    landing.reject(new RequestError("network"));
    await user.click(await screen.findByRole("button", { name: "Tentar de novo" }));

    expect(updateProfileMock.mock.calls).toEqual([[{ name: "Ana Silva" }], [{ name: "Ana Silva" }]]);
    expect(await screen.findByRole("heading", { name: "Ana Silva" })).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Nome" })).not.toBeInTheDocument();
  });
});

describe("ProfilePage Pix key row", () => {
  it("shows only the type and the masked hint", () => {
    render(<ProfilePage />);

    expect(screen.getByRole("button", { name: "Chave Pix" })).toHaveAccessibleDescription("E-mail a**@test.com");
  });

  it("says when no key exists", () => {
    useAppStore.setState({ hydrated: true, me: userWithoutPix });
    ownPixOverride.current = { kind: "missing" };
    render(<ProfilePage />);

    expect(screen.getByRole("button", { name: "Chave Pix" })).toHaveAccessibleDescription("Nenhuma chave cadastrada");
  });

  it("opens the centered dialog with a seeded type and empty key", async () => {
    const user = userEvent.setup();
    render(<ProfilePage />);

    await user.click(screen.getByRole("button", { name: "Chave Pix" }));

    expect(screen.getByRole("radio", { name: "E-mail" })).toBeChecked();
    expect(screen.getByLabelText("Chave")).toHaveValue("");
  });

  it.each([
    {
      status: { kind: "locked" },
      text: "Desbloqueie sua conta neste aparelho para ver sua chave Pix.",
      disabled: true,
    },
    {
      status: { kind: "invalid" },
      text: "Não deu para abrir sua chave Pix. Cadastre de novo.",
      disabled: false,
    },
    {
      status: { kind: "error", code: "unknown" },
      text: "Não deu para carregar sua chave Pix agora.",
      disabled: false,
    },
  ] as const)("shows the copy and button state for $status.kind", ({ status, text, disabled }) => {
    ownPixOverride.current = status;
    render(<ProfilePage />);

    const row = screen.getByRole("button", { name: "Chave Pix" });
    expect(row).toHaveAccessibleDescription(text);
    expect(row.hasAttribute("disabled")).toBe(disabled);
  });

  it("shows a skeleton row for the Pix key while it loads", () => {
    ownPixOverride.current = { kind: "loading" };
    render(<ProfilePage />);

    expect(screen.getByRole("status", { name: "Carregando sua chave Pix…" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Chave Pix" })).toBeDisabled();
  });

  it("formats digits as a Brazilian phone mask when phone is selected", async () => {
    const user = userEvent.setup();
    render(<ProfilePage />);

    await user.click(screen.getByRole("button", { name: "Chave Pix" }));
    await user.click(screen.getByRole("radio", { name: "Telefone" }));
    await user.type(screen.getByPlaceholderText("(11) 99999-9999"), "11999998888");

    expect(
      await screen.findByDisplayValue("(11) 99999-8888"),
    ).toBeInTheDocument();
  });

  it("submits the phone key with a +55 prefix and shows the success toast", async () => {
    const user = userEvent.setup();
    render(<ProfilePage />);

    await user.click(screen.getByRole("button", { name: "Chave Pix" }));
    await user.click(screen.getByRole("radio", { name: "Telefone" }));
    await user.type(screen.getByPlaceholderText("(11) 99999-9999"), "11999998888");
    await user.click(screen.getByRole("button", { name: "Salvar" }));

    expect(saveVaultProfilePixMock).toHaveBeenCalledWith("u1", { v: 1, type: "phone", key: "+5511999998888" });

    await waitFor(() => {
      expect(toastSuccessMock).toHaveBeenCalledWith("Chave Pix atualizada");
    });
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
  });

  it("keeps the dialog open with the typed value when the save fails", async () => {
    const user = userEvent.setup();
    saveVaultProfilePixMock.mockRejectedValueOnce(new RequestError("invalid_argument"));
    render(<ProfilePage />);

    await user.click(screen.getByRole("button", { name: "Chave Pix" }));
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

    await user.click(screen.getByRole("button", { name: "Chave Pix" }));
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

    await user.click(screen.getByRole("button", { name: "Chave Pix" }));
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

  it("signs out only after the confirmation, then goes to /auth", async () => {
    const user = userEvent.setup();
    render(<ProfilePage />);

    await user.click(screen.getByRole("button", { name: "Sair" }));
    const question = within(await screen.findByRole("alertdialog", { name: "Sair da conta?" }));
    expect(mockSignOut).not.toHaveBeenCalled();
    await user.click(question.getByRole("button", { name: "Sair" }));

    await waitFor(() => {
      expect(mockSignOut).toHaveBeenCalledTimes(1);
      expect(mockRouterReplace).toHaveBeenCalledWith("/auth");
    });
  });

  it("does not sign out when the confirmation is cancelled", async () => {
    const user = userEvent.setup();
    render(<ProfilePage />);

    await user.click(screen.getByRole("button", { name: "Sair" }));
    await user.click(await screen.findByRole("button", { name: "Cancelar" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(mockSignOut).not.toHaveBeenCalled();
  });

  it("keeps the profile open and retries without asking again after sign out failure", async () => {
    const user = userEvent.setup();
    mockSignOut
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce({ error: null });
    render(<ProfilePage />);

    await user.click(screen.getByRole("button", { name: "Sair" }));
    const question = within(await screen.findByRole("alertdialog", { name: "Sair da conta?" }));
    await user.click(question.getByRole("button", { name: "Sair" }));
    await user.click(await screen.findByRole("button", { name: "Tentar sair de novo" }));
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

    const toggle = screen.getByRole("switch", { name: "Comemorações" });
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

    expect(screen.getByRole("switch", { name: "Comemorações" })).not.toBeChecked();
  });
});

describe("ProfilePage sounds toggle", () => {
  afterEach(() => {
    localStorage.removeItem("sounds");
  });

  it("turns sounds off in the Android app and stores the choice, then restores them", async () => {
    const available = vi.spyOn(Capacitor, "isPluginAvailable").mockImplementation((name) => name === "Sounds");
    const user = userEvent.setup();
    render(<ProfilePage />);

    const toggle = screen.getByRole("switch", { name: "Sons" });
    expect(toggle).toBeChecked();
    await user.click(toggle);

    expect(toggle).not.toBeChecked();
    expect(localStorage.getItem("sounds")).toBe("off");

    await user.click(toggle);

    expect(toggle).toBeChecked();
    expect(localStorage.getItem("sounds")).toBeNull();
    available.mockRestore();
  });

  it("offers no sounds switch where the app cannot play them", () => {
    render(<ProfilePage />);

    expect(screen.getByRole("switch", { name: "Comemorações" })).toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: "Sons" })).not.toBeInTheDocument();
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
