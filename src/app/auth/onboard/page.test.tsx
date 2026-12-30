import React from "react";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { OnboardForm } from "@/account/ui/onboarding/onboard-form";
import type { Me } from "@/people/domain/person";
import type { OnboardingSubmit } from "@/account/domain/onboarding";
import { findPersonByHandle } from "@/groups/application/find-person";
import { startNewSession } from "@/shared/backend/session";

vi.mock("@/groups/application/find-person", () => ({
  findPersonByHandle: vi.fn(),
}));
const lookup = vi.mocked(findPersonByHandle);

const nav = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: nav.replace }) }));
const authMocks = vi.hoisted(() => ({
  attachAuthListener: vi.fn<(onSignedOut: () => void, onError: (error: unknown) => void) => () => void>(() => () => {}),
}));
vi.mock("@/account/application/sign-in-listener", () => authMocks);
const deletionMocks = vi.hoisted(() => {
  class AccountLocalWipeError extends Error {
    readonly causes: unknown[];

    constructor(causes: unknown[]) {
      super("local wipe failed");
      this.name = "AccountLocalWipeError";
      this.causes = causes;
    }
  }
  class AccountDeletionOutcomeUnknownError extends Error {}
  return { deleteAccount: vi.fn(), AccountLocalWipeError, AccountDeletionOutcomeUnknownError };
});
vi.mock("@/account/application/delete-account", () => deletionMocks);

beforeEach(() => {
  lookup.mockReset().mockResolvedValue(null);
  nav.replace.mockReset();
  deletionMocks.deleteAccount.mockReset().mockResolvedValue({ ok: true, userId: "user-a" });
});
afterEach(() => {
  vi.useRealTimers();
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

const submit = vi.fn<OnboardingSubmit>().mockResolvedValue(undefined);

async function advanceToPixStep(user: ReturnType<typeof userEvent.setup>) {
  await screen.findByDisplayValue("ana_costa");
  await user.click(screen.getByRole("button", { name: /Continuar/i }));
  await screen.findByRole("heading", { name: "Sua chave Pix" });
}

describe("handle availability", () => {
  it("debounces checks, cancels replaced requests and ignores stale availability", async () => {
    vi.useFakeTimers();
    const first = Promise.withResolvers<null>();
    lookup.mockReturnValueOnce(first.promise);
    lookup.mockResolvedValueOnce({ ...me, id: "other", handle: "ocupado", key: null });
    render(<OnboardForm me={me} submit={submit} next="/app" />);
    const field = screen.getByLabelText("Handle");
    fireEvent.change(field, { target: { value: "novo_nome" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(499);
    });
    expect(lookup).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    const signal = lookup.mock.calls[0][1];
    fireEvent.change(field, { target: { value: "ocupado" } });
    expect(signal?.aborted).toBe(true);
    await act(async () => {
      first.resolve(null);
    });
    expect(screen.getByRole("status")).toHaveTextContent("Verificando");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(screen.getByRole("status")).toHaveTextContent("Já está em uso");
    expect(screen.getByRole("button", { name: "Continuar" })).toBeDisabled();
    fireEvent.change(field, { target: { value: "outro_nome" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continuar" })).toBeEnabled();
  });

  it("does not call a failed lookup available or leave pending work on unmount", async () => {
    vi.useFakeTimers();
    lookup.mockRejectedValueOnce(new Error("offline"));
    const { unmount } = render(<OnboardForm me={me} submit={submit} next="/app" />);
    fireEvent.change(screen.getByLabelText("Handle"), { target: { value: "novo_nome" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(screen.getByRole("status")).toHaveTextContent("Não conseguimos verificar agora.");
    fireEvent.change(screen.getByLabelText("Handle"), { target: { value: "outra_pessoa" } });
    unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(lookup).toHaveBeenCalledTimes(1);
  });
});

describe("OnboardForm Pix skip", () => {
  it("renders Nome and Handle together on the profile step", () => {
    render(<OnboardForm me={me} submit={submit} next="/app" />);
    expect(screen.getByLabelText("Nome")).toHaveValue("Ana Costa");
    expect(screen.getByLabelText("Handle")).toHaveValue("ana_costa");
  });

  it("says what the key is for, who can open it, and lets the person skip", async () => {
    const user = userEvent.setup();
    render(<OnboardForm me={me} submit={submit} next="/app" />);

    await advanceToPixStep(user);

    expect(screen.getByText("É por ela que a galera te paga.")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Sua chave Pix é criptografada no seu aparelho antes de ir para o servidor. As pessoas dos seus grupos conseguem abri-la para gerar o código de pagamento.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pular por agora" })).toBeInTheDocument();
  });

  beforeEach(() => {
    submit.mockClear();
  });

  it("offers the e-mail only as an explicit chip and never pre-fills the key", async () => {
    const user = userEvent.setup();
    render(<OnboardForm me={me} submit={submit} next="/app" />);

    await advanceToPixStep(user);

    const input = screen.getByRole("textbox", { name: "Chave" });
    expect(input).toHaveValue("");
    expect(screen.getByRole("button", { name: /Começar a usar/i })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: /Usar meu e-mail/i }));
    expect(input).toHaveValue("ana@example.com");
    expect(screen.queryByRole("button", { name: /Usar meu e-mail/i })).not.toBeInTheDocument();

    await user.clear(input);
    expect(input).toHaveValue("");
    expect(screen.getByRole("button", { name: /Começar a usar/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Usar meu e-mail/i })).toBeInTheDocument();
  });

  it("never offers an Apple Hide My Email address as the Pix key", async () => {
    const user = userEvent.setup();
    const relayMe: Me = { ...me, email: "x7k2p9qd4m@privaterelay.appleid.com" };
    render(<OnboardForm me={relayMe} submit={submit} next="/app" />);

    await advanceToPixStep(user);

    expect(screen.getByPlaceholderText("seu@email.com")).toHaveValue("");
    expect(screen.queryByRole("button", { name: /Usar meu e-mail/i })).not.toBeInTheDocument();
  });

  it("submits skip intent without a Pix key", async () => {
    const user = userEvent.setup();
    render(<OnboardForm me={me} submit={submit} next="/app" />);

    await advanceToPixStep(user);
    await user.click(screen.getByRole("button", { name: "Pular por agora" }));

    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(submit.mock.calls[0][0]).toEqual({ handle: "ana_costa", name: "Ana Costa", pix: null });
  });

  it("shows Pulando… on the skip button and holds the form while the skip is saved", async () => {
    const user = userEvent.setup();
    submit.mockReturnValueOnce(Promise.withResolvers<never>().promise);
    render(<OnboardForm me={me} submit={submit} next="/app" />);

    await advanceToPixStep(user);
    await user.click(screen.getByRole("button", { name: "Pular por agora" }));

    expect(screen.getByRole("button", { name: "Pulando…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Começar a usar/i })).toBeDisabled();
  });
});

describe("OnboardForm phone Pix key", () => {
  beforeEach(() => {
    submit.mockClear();
  });

  it("renders the Telefone Pix key option on the Pix step", async () => {
    const user = userEvent.setup();
    render(<OnboardForm me={me} submit={submit} next="/app" />);

    await advanceToPixStep(user);

    expect(screen.getByRole("radio", { name: "Telefone" })).toBeInTheDocument();
  });

  it("selecting Telefone switches placeholder and inputMode to numeric", async () => {
    const user = userEvent.setup();
    render(<OnboardForm me={me} submit={submit} next="/app" />);

    await advanceToPixStep(user);
    await user.click(screen.getByRole("radio", { name: "Telefone" }));

    const input = await screen.findByPlaceholderText("(11) 99999-9999");
    expect(input).toHaveAttribute("inputmode", "numeric");
  });

  it("formats a typed phone number and submits without client identity fields", async () => {
    const user = userEvent.setup();
    render(<OnboardForm me={me} submit={submit} next="/app" />);

    await advanceToPixStep(user);
    await user.click(screen.getByRole("radio", { name: "Telefone" }));

    const input = await screen.findByPlaceholderText("(11) 99999-9999");
    fireEvent.change(input, { target: { value: "11999998888" } });

    await waitFor(() => {
      expect(screen.getByPlaceholderText("(11) 99999-9999")).toHaveValue("(11) 99999-8888");
    });

    await user.click(screen.getByRole("button", { name: /Começar a usar/i }));

    await waitFor(() => {
      expect(submit).toHaveBeenCalledTimes(1);
    });
    expect(submit.mock.calls[0][0]).toEqual({
      handle: "ana_costa",
      name: "Ana Costa",
      pix: { v: 1, type: "phone", key: "+5511999998888" },
    });
  });
});

async function switchAccount(user: UserEvent) {
  await user.click(screen.getByRole("button", { name: "Usar outra conta" }));
  const question = await screen.findByRole("alertdialog", { name: "Usar outra conta?" });
  await user.click(within(question).getByRole("button", { name: "Trocar de conta" }));
}

describe("switching accounts", () => {
  it("keeps the unfinished account when the person cancels", async () => {
    const user = userEvent.setup();
    render(<OnboardForm me={me} submit={submit} next="/app" />);

    await user.click(screen.getByRole("button", { name: "Usar outra conta" }));
    const question = await screen.findByRole("alertdialog", { name: "Usar outra conta?" });
    expect(question).toHaveAccessibleDescription("O cadastro com ana@example.com é apagado.");
    await user.click(within(question).getByRole("button", { name: "Cancelar" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(deletionMocks.deleteAccount).not.toHaveBeenCalled();
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it("discards the unfinished account and returns to auth with the original destination", async () => {
    const user = userEvent.setup();
    render(<OnboardForm me={me} submit={submit} next="/invite?token=abc" />);

    expect(screen.getByText("ana@example.com")).toBeInTheDocument();
    await switchAccount(user);

    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/auth?next=%2Finvite%3Ftoken%3Dabc"));
    expect(deletionMocks.deleteAccount).toHaveBeenCalledTimes(1);
    expect(deletionMocks.deleteAccount).toHaveBeenCalledWith("user-a", expect.any(Function));
  });

  it("still leaves when the account is gone but the local wipe failed", async () => {
    deletionMocks.deleteAccount.mockRejectedValueOnce(new deletionMocks.AccountLocalWipeError([new Error("wipe")]));
    const user = userEvent.setup();
    render(<OnboardForm me={me} submit={submit} next="/app" />);

    await switchAccount(user);

    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/auth?next=%2Fapp"));
  });

  it.each([
    [
      "the server refuses",
      () => deletionMocks.deleteAccount.mockResolvedValueOnce({ ok: false, code: "deletion_failed", retryable: true }),
    ],
    ["the request fails", () => deletionMocks.deleteAccount.mockRejectedValueOnce(new TypeError("Failed to fetch"))],
  ])("stays put and explains when %s", async (_case, arrange) => {
    arrange();
    const user = userEvent.setup();
    render(<OnboardForm me={me} submit={submit} next="/app" />);

    await switchAccount(user);

    expect(await screen.findByRole("alert")).toHaveTextContent("Não deu pra sair agora");
    expect(nav.replace).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Usar outra conta" })).toBeEnabled();
  });

  it("keeps a newer session's navigation when the discard settles late", async () => {
    const flight = Promise.withResolvers<{ ok: true; userId: string }>();
    deletionMocks.deleteAccount.mockReturnValueOnce(flight.promise);
    const user = userEvent.setup();
    render(<OnboardForm me={me} submit={submit} next="/app" />);

    await switchAccount(user);
    expect(deletionMocks.deleteAccount).toHaveBeenCalledWith("user-a", expect.any(Function));

    startNewSession();
    flight.resolve({ ok: true, userId: "user-a" });
    await act(async () => {});

    expect(nav.replace).not.toHaveBeenCalled();
  });

  it("logs a partial wipe it no longer owns instead of leaving", async () => {
    const flight = Promise.withResolvers<never>();
    deletionMocks.deleteAccount.mockReturnValueOnce(flight.promise);
    const user = userEvent.setup();
    render(<OnboardForm me={me} submit={submit} next="/app" />);

    await switchAccount(user);

    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    startNewSession();
    flight.reject(new deletionMocks.AccountLocalWipeError([]));
    await act(async () => {});

    expect(nav.replace).not.toHaveBeenCalled();
    expect(consoleError).toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it("resets local state when the session ends while onboarding", async () => {
    render(<OnboardForm me={me} submit={submit} next="/app" />);

    const [onSignedOut] = authMocks.attachAuthListener.mock.calls[0];
    act(() => {
      onSignedOut();
    });

    expect(nav.replace).toHaveBeenCalledWith("/auth?next=%2Fapp");
  });
});

describe("onboarding name prefill", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });
  afterEach(() => {
    window.sessionStorage.clear();
  });

  it("prefills with pending Apple name when present for user", () => {
    window.sessionStorage.setItem(
      "dividimos:pending-sign-in-name",
      JSON.stringify({ userId: "user-a", name: "Apple User Name" }),
    );
    render(<OnboardForm me={me} submit={submit} next="/app" />);
    expect(screen.getByLabelText("Nome")).toHaveValue("Apple User Name");
  });

  it("prefills empty string when private relay email local part equals me.name", () => {
    const relayMe: Me = {
      ...me,
      name: "relay123",
      email: "relay123@privaterelay.appleid.com",
    };
    render(<OnboardForm me={relayMe} submit={submit} next="/app" />);
    expect(screen.getByLabelText("Nome")).toHaveValue("");
  });

  it("submits the name Apple shared", async () => {
    window.sessionStorage.setItem(
      "dividimos:pending-sign-in-name",
      JSON.stringify({ userId: "user-a", name: "Apple User Name" }),
    );
    const user = userEvent.setup();
    submit.mockResolvedValueOnce(undefined);
    render(<OnboardForm me={me} submit={submit} next="/app" />);

    await advanceToPixStep(user);
    await user.click(screen.getByRole("button", { name: "Pular por agora" }));

    await waitFor(() => expect(submit).toHaveBeenCalled());
    expect(submit).toHaveBeenLastCalledWith(expect.objectContaining({ name: "Apple User Name" }));
  });
});
