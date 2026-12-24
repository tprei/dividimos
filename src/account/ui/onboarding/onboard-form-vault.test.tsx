import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { OnboardVaultForm, vaultOnboardingSubmit } from "./onboard-form-vault";
import type { Me } from "@/people/domain/person";
import { completeOnboarding } from "@/account/application/finish-onboarding";
import { RequestError } from "@/shared/kernel/request-error";
import { findPersonByHandle } from "@/groups/application/find-person";

vi.mock("@/account/application/finish-onboarding", () => ({
  completeOnboarding: vi.fn(),
}));
const keyed = vi.mocked(completeOnboarding);

vi.mock("@/groups/application/find-person", () => ({
  findPersonByHandle: vi.fn(),
}));
const lookup = vi.mocked(findPersonByHandle);

const nav = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: nav.replace }) }));
const authMocks = vi.hoisted(() => ({ attachAuthListener: vi.fn(() => () => {}) }));
vi.mock("@/account/application/sign-in-listener", () => authMocks);
const deletionMocks = vi.hoisted(() => {
  class AccountLocalWipeError extends Error {}
  class AccountDeletionOutcomeUnknownError extends Error {}
  return { deleteAccount: vi.fn(), AccountLocalWipeError, AccountDeletionOutcomeUnknownError };
});
vi.mock("@/account/application/delete-account", () => deletionMocks);

beforeEach(() => {
  keyed.mockReset().mockResolvedValue({ kind: "completed" });
  lookup.mockReset().mockResolvedValue(null);
  nav.replace.mockReset();
});

const me: Me = {
  id: "user-a",
  handle: "ana_costa",
  name: "Ana Costa",
  avatarUrl: null,
  isBot: false,
  email: "ana@example.com",
  onboarded: false,
  notificationPreferences: {},
};

async function advanceToPixStep(user: UserEvent) {
  await screen.findByDisplayValue("ana_costa");
  await user.click(screen.getByRole("button", { name: /Continuar/i }));
  await screen.findByRole("heading", { name: "Chave Pix" });
}

async function submitEmailKey(user: UserEvent) {
  await advanceToPixStep(user);
  await user.click(screen.getByRole("button", { name: /Usar meu e-mail/i }));
  await user.click(screen.getByRole("button", { name: /Começar a usar/i }));
}

describe("OnboardVaultForm", () => {
  it("saves the Pix key through keyed onboarding and leaves", async () => {
    const user = userEvent.setup();
    render(<OnboardVaultForm me={me} next="/app" />);

    await submitEmailKey(user);

    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/app"));
    expect(keyed).toHaveBeenCalledWith({
      expectedUserId: "user-a",
      handle: "ana_costa",
      name: "Ana Costa",
      pix: { v: 1, type: "email", key: "ana@example.com" },
    });
  });

  it("leaves when the keyed onboarding was already completed", async () => {
    keyed.mockResolvedValueOnce({ kind: "already_completed" });
    const user = userEvent.setup();
    render(<OnboardVaultForm me={me} next="/app" />);

    await submitEmailKey(user);

    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/app"));
  });

  it("skips the Pix key through keyed onboarding", async () => {
    const user = userEvent.setup();
    render(<OnboardVaultForm me={me} next="/invite?token=abc" />);

    await advanceToPixStep(user);
    await user.click(screen.getByRole("button", { name: "Pular por agora" }));

    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/invite?token=abc"));
    expect(keyed).toHaveBeenCalledWith({
      expectedUserId: "user-a",
      handle: "ana_costa",
      name: "Ana Costa",
      pix: null,
    });
  });

  it("asks for the device unlock when keys are locked and still allows skipping", async () => {
    keyed.mockRejectedValueOnce(new RequestError("account_locked"));
    const user = userEvent.setup();
    render(<OnboardVaultForm me={me} next="/app" />);

    await submitEmailKey(user);

    expect(
      await screen.findByText(
        "Desbloqueie sua conta neste aparelho para salvar a chave Pix, ou pule esta etapa.",
      ),
    ).toBeInTheDocument();
    expect(nav.replace).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Pular por agora" }));
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/app"));
  });

  it("routes a taken handle back to the profile step", async () => {
    keyed.mockRejectedValueOnce(new RequestError("handle_taken"));
    const user = userEvent.setup();
    render(<OnboardVaultForm me={me} next="/app" />);

    await submitEmailKey(user);

    expect(await screen.findByText("Handle já em uso. Escolha outro.")).toBeInTheDocument();
    expect(screen.getByLabelText("Handle")).toHaveValue("ana_costa");
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it("reports an expired session without leaving", async () => {
    keyed.mockRejectedValueOnce(new RequestError("unauthenticated"));
    const user = userEvent.setup();
    render(<OnboardVaultForm me={me} next="/app" />);

    await submitEmailKey(user);

    expect(await screen.findByText("Sessão expirada")).toBeInTheDocument();
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it("rejects an invalid Pix key before calling keyed onboarding", async () => {
    const user = userEvent.setup();
    render(<OnboardVaultForm me={me} next="/app" />);

    await advanceToPixStep(user);
    await user.click(screen.getByRole("button", { name: "CPF" }));
    await user.type(screen.getByRole("textbox", { name: "Chave Pix" }), "123");
    await user.click(screen.getByRole("button", { name: /Começar a usar/i }));

    expect(
      await screen.findByText("Chave Pix inválida para o tipo selecionado"),
    ).toBeInTheDocument();
    expect(keyed).not.toHaveBeenCalled();
    expect(nav.replace).not.toHaveBeenCalled();
  });
});

describe("vaultOnboardingSubmit", () => {
  it("maps unexpected failures to the save error copy", async () => {
    keyed.mockRejectedValueOnce(new Error("offline"));

    await expect(
      vaultOnboardingSubmit("user-a")({ handle: "ana_costa", name: "Ana Costa", pix: null }),
    ).resolves.toEqual({ error: "Não foi possível salvar sua conta. Tente novamente." });
  });
});
