import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { OwnPixStatus } from "@/settlements/domain/pix-key";
import type { Me } from "@/people/domain/person";
import { useAppStore } from "@/store/app-store";
import type * as PixVaultSyncModule from "@/settlements/application/keep-pix-shared";
import { RequestError } from "@/shared/kernel/request-error";

const { saveVaultProfilePixMock, selectVaultOwnPixMock } = vi.hoisted(() => ({
  saveVaultProfilePixMock: vi.fn(),
  selectVaultOwnPixMock: vi.fn(),
}));
vi.mock("@/settlements/application/keep-pix-shared", async (importOriginal) => ({
  ...(await importOriginal<typeof PixVaultSyncModule>()),
  saveVaultProfilePix: saveVaultProfilePixMock,
  selectVaultOwnPix: selectVaultOwnPixMock,
}));

const LOADING: OwnPixStatus = { kind: "loading" };

import { PixKeyDialog } from "./pix-key-dialog";

const me: Me = {
  id: "u1",
  name: "Ana Costa",
  handle: "anacosta",
  email: "ana@test.com",
  avatarUrl: null,
  isBot: false,
  onboarded: true,
  notificationPreferences: {},
};

function setup() {
  const onOpenChange = vi.fn();
  const onSaved = vi.fn();
  render(
    <PixKeyDialog
      open
      onOpenChange={onOpenChange}
      me={me}
      onSaved={onSaved}
    />,
  );
  return { onOpenChange, onSaved };
}

beforeEach(() => {
  vi.resetAllMocks();
  useAppStore.getState().reset();
  selectVaultOwnPixMock.mockReturnValue(LOADING);
});

describe("PixKeyDialog", () => {
  it("seeds the type from the own Pix status and starts with an empty key", () => {
    selectVaultOwnPixMock.mockReturnValue({ kind: "ready", type: "cpf", hint: "***.456.789-**" });
    setup();

    expect(screen.getByRole("radio", { name: "CPF" })).toBeChecked();
    expect(screen.getByLabelText("Chave")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Salvar" })).toBeDisabled();
  });

  it("clears the typed value when the type changes", async () => {
    const user = userEvent.setup();
    setup();

    await user.type(screen.getByLabelText("Chave"), "ana@test.com");
    await user.click(screen.getByRole("radio", { name: "Telefone" }));

    expect(screen.getByLabelText("Chave")).toHaveValue("");
  });

  it("formats phone input and submits the +55 prefixed key", async () => {
    const user = userEvent.setup();
    const { onSaved, onOpenChange } = setup();
    await user.click(screen.getByRole("radio", { name: "Telefone" }));
    await user.type(screen.getByPlaceholderText("(11) 99999-9999"), "11999998888");
    expect(screen.getByLabelText("Chave")).toHaveValue("(11) 99999-8888");

    await user.click(screen.getByRole("button", { name: "Salvar" }));

    expect(saveVaultProfilePixMock).toHaveBeenCalledWith("u1", { v: 1, type: "phone", key: "+5511999998888" });

    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledTimes(1);
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
  });

  it("submits a CPF as digits only", async () => {
    const user = userEvent.setup();
    const { onSaved } = setup();
    await user.click(screen.getByRole("radio", { name: "CPF" }));
    await user.type(screen.getByPlaceholderText("000.000.000-00"), "52998224725");
    expect(screen.getByLabelText("Chave")).toHaveValue("529.982.247-25");

    await user.click(screen.getByRole("button", { name: "Salvar" }));

    expect(saveVaultProfilePixMock).toHaveBeenCalledWith("u1", { v: 1, type: "cpf", key: "52998224725" });
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });

  it("rejects a CPF with wrong check digits without calling the server", async () => {
    const user = userEvent.setup();
    const { onSaved } = setup();
    await user.click(screen.getByRole("radio", { name: "CPF" }));
    await user.type(screen.getByPlaceholderText("000.000.000-00"), "12345678901");

    await user.click(screen.getByRole("button", { name: "Salvar" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "CPF inválido. Confira os números.",
    );
    expect(saveVaultProfilePixMock).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("strips a pasted country code from a phone key", async () => {
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByRole("radio", { name: "Telefone" }));
    await user.type(screen.getByPlaceholderText("(11) 99999-9999"), "+5511999998888");
    expect(screen.getByLabelText("Chave")).toHaveValue("(11) 99999-8888");

    await user.click(screen.getByRole("button", { name: "Salvar" }));

    expect(saveVaultProfilePixMock).toHaveBeenCalledWith("u1", { v: 1, type: "phone", key: "+5511999998888" });
  });

  it("keeps only uuid characters for a random key", async () => {
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByRole("radio", { name: "Chave aleatória" }));
    await user.type(
      screen.getByPlaceholderText("xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"),
      "ABC-123xyz!",
    );

    expect(screen.getByLabelText("Chave")).toHaveValue("abc-123");
  });

  it("pastes a copied key into the chosen type's format", async () => {
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByRole("radio", { name: "Telefone" }));
    await navigator.clipboard.writeText(" +55 11 99999-8888 ");
    await user.click(screen.getByRole("button", { name: "Colar" }));

    await waitFor(() => expect(screen.getByLabelText("Chave")).toHaveValue("(11) 99999-8888"));
  });

  it("selects CPF for a copied CPF instead of turning it into a phone", async () => {
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByRole("radio", { name: "Telefone" }));
    await navigator.clipboard.writeText("529.982.247-25");
    await user.click(screen.getByRole("button", { name: "Colar" }));

    await waitFor(() => expect(screen.getByRole("radio", { name: "CPF" })).toBeChecked());
    expect(screen.getByLabelText("Chave")).toHaveValue("529.982.247-25");
  });

  it("asks which one when a key pasted into the field could be a CPF or a phone", async () => {
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByRole("radio", { name: "Telefone" }));
    await user.click(screen.getByLabelText("Chave"));
    await user.paste("11987654374");

    expect(screen.getByText("É CPF ou telefone?")).toBeInTheDocument();
    expect(screen.getByLabelText("Chave")).toHaveValue("11987654374");
    expect(screen.getByRole("button", { name: "Salvar" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "CPF" }));
    expect(screen.getByRole("radio", { name: "CPF" })).toBeChecked();
    expect(screen.getByLabelText("Chave")).toHaveValue("119.876.543-74");
  });

  it("says what to do when the browser does not let the app read what was copied", async () => {
    const user = userEvent.setup();
    setup();
    vi.spyOn(navigator.clipboard, "readText").mockRejectedValueOnce(new DOMException("denied", "NotAllowedError"));
    await user.click(screen.getByRole("button", { name: "Colar" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Não deu para ler o que você copiou. Cole direto no campo.");
    await user.type(screen.getByLabelText("Chave"), "a");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("offers the account's own e-mail", async () => {
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByRole("button", { name: "Usar meu e-mail" }));

    expect(screen.getByLabelText("Chave")).toHaveValue("ana@test.com");
    expect(screen.queryByRole("button", { name: "Usar meu e-mail" })).not.toBeInTheDocument();
  });

  it("keeps the dialog open with the typed value and shows the error when the save fails", async () => {
    const user = userEvent.setup();
    const { onSaved, onOpenChange } = setup();
    saveVaultProfilePixMock.mockRejectedValueOnce(new RequestError("invalid_argument"));

    await user.type(screen.getByLabelText("Chave"), "valid@example.com");
    await user.click(screen.getByRole("button", { name: "Salvar" }));

    expect(
      await screen.findByRole("alert"),
    ).toHaveTextContent("Alguns dados estão inválidos.");
    expect(screen.getByLabelText("Chave")).toHaveValue("valid@example.com");
    expect(onSaved).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  const field = () => screen.getByLabelText("Chave");
  const save = () => screen.getByRole("button", { name: "Salvar" });
  const choose = (user: ReturnType<typeof userEvent.setup>, name: string) => user.click(screen.getByRole("radio", { name }));

  async function pasteIntoField(user: ReturnType<typeof userEvent.setup>, text: string) {
    await user.click(field());
    await user.paste(text);
  }

  it.each([
    ["ten of its digits", "", "1198765437", "4"],
    ["the middle of it", "119876", "543", "74"],
  ])("keeps CPF chosen when a person pastes %s", async (_, before, pasted, after) => {
    const user = userEvent.setup();
    setup();
    await choose(user, "CPF");
    if (before !== "") await user.type(field(), before);
    await pasteIntoField(user, pasted);
    await user.type(field(), after);

    expect(screen.getByRole("radio", { name: "CPF" })).toBeChecked();
    expect(field()).toHaveValue("119.876.543-74");
    await user.click(save());
    expect(saveVaultProfilePixMock).toHaveBeenCalledExactlyOnceWith("u1", { v: 1, type: "cpf", key: "11987654374" });
  });

  it("does not turn a CPF missing its leading zero into a landline", async () => {
    const user = userEvent.setup();
    setup();
    await choose(user, "CPF");
    await pasteIntoField(user, "1234567890");

    expect(screen.getByRole("radio", { name: "CPF" })).toBeChecked();
    expect(field()).toHaveValue("123.456.789-0");
    await user.click(save());
    expect(await screen.findByRole("alert")).toHaveTextContent("CPF inválido. Confira os números.");
    expect(saveVaultProfilePixMock).not.toHaveBeenCalled();
  });

  it("keeps a number with a country code but no + as it came while CPF is chosen", async () => {
    const user = userEvent.setup();
    setup();
    await choose(user, "CPF");
    await pasteIntoField(user, "5511999998888");

    expect(screen.getByRole("radio", { name: "CPF" })).toBeChecked();
    expect(field()).toHaveValue("5511999998888");
    expect(save()).toBeDisabled();
  });

  it("takes ten bare digits as a phone only when Telefone is chosen", async () => {
    const user = userEvent.setup();
    setup();
    await pasteIntoField(user, "1133334444");

    expect(screen.getByRole("radio", { name: "E-mail" })).toBeChecked();
    expect(field()).toHaveValue("1133334444");
    expect(save()).toBeDisabled();
  });

  it("does not answer the open question with one more key", async () => {
    const user = userEvent.setup();
    setup();
    await choose(user, "Telefone");
    await pasteIntoField(user, "11987654374");
    await user.type(field(), "4");

    expect(field()).toHaveValue("119876543744");
    expect(save()).toBeDisabled();
    expect(saveVaultProfilePixMock).not.toHaveBeenCalled();
  });

  it("reads a whole CPF that a keyboard inserts over a phone number", async () => {
    const user = userEvent.setup();
    setup();
    await choose(user, "Telefone");
    await user.type(field(), "11999998888");
    fireEvent.input(field(), { target: { value: "529.982.247-25" }, inputType: "insertText", data: "529.982.247-25" });

    expect(screen.getByRole("radio", { name: "CPF" })).toBeChecked();
    expect(field()).toHaveValue("529.982.247-25");
  });

  it("saves the phone typed over everything while the question was open", async () => {
    const user = userEvent.setup();
    setup();
    await choose(user, "Telefone");
    await pasteIntoField(user, "11987654374");
    await user.type(field(), "21987651234", { initialSelectionStart: 0, initialSelectionEnd: 11 });

    expect(field()).toHaveValue("(21) 98765-1234");
    await user.click(save());
    expect(saveVaultProfilePixMock).toHaveBeenCalledExactlyOnceWith("u1", { v: 1, type: "phone", key: "+5521987651234" });
  });

  it("does not let typing choose a type after an unread paste", async () => {
    const user = userEvent.setup();
    setup();
    await pasteIntoField(user, "minha chave");
    await user.clear(field());
    await pasteIntoField(user, "x");
    await user.type(field(), "11999998888", { initialSelectionStart: 0, initialSelectionEnd: 1 });

    expect(screen.getByRole("radio", { name: "E-mail" })).toBeChecked();
    expect(save()).toBeDisabled();
  });

  it.each([
    ["CPF", "529982247250", "CPF", "CPF inválido. Confira os números."],
    ["Telefone", "119999988887", "Telefone", "Telefone inválido. Use DDD + número."],
  ])("cuts nothing off a %s typed with a digit too many", async (_, typed, type, message) => {
    const user = userEvent.setup();
    setup();
    await choose(user, type);
    await user.type(field(), typed);

    expect(field()).toHaveValue(typed);
    await user.click(save());
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(saveVaultProfilePixMock).not.toHaveBeenCalled();
  });

  it.each(["+55 11 99999-8888", "11999998888"])("saves a phone pasted as %s", async (pasted) => {
    const user = userEvent.setup();
    setup();
    await choose(user, "Telefone");
    await pasteIntoField(user, pasted);
    await user.click(save());

    expect(saveVaultProfilePixMock).toHaveBeenCalledExactlyOnceWith("u1", { v: 1, type: "phone", key: "+5511999998888" });
  });

  it.each([
    ["CPF", { v: 1, type: "cpf", key: "11987654374" }],
    ["Telefone", { v: 1, type: "phone", key: "+5511987654374" }],
  ])("saves an ambiguous number answered as %s", async (answer, saved) => {
    const user = userEvent.setup();
    setup();
    await pasteIntoField(user, "11987654374");
    await user.click(screen.getByRole("button", { name: answer }));
    await user.click(save());

    expect(saveVaultProfilePixMock).toHaveBeenCalledExactlyOnceWith("u1", saved);
  });
});
