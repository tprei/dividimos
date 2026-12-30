import { fireEvent, render, screen } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Me } from "@/people/domain/person";
import type * as KeepPixSharedModule from "@/settlements/application/keep-pix-shared";
import type { PixKeyType } from "@/settlements/domain/pix-key";
import { useAppStore } from "@/store/app-store";
import { PixKeyDialog } from "./pix-key-dialog";

const mocks = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock("@/settlements/application/keep-pix-shared", async (importOriginal) => ({
  ...(await importOriginal<typeof KeepPixSharedModule>()),
  saveVaultProfilePix: mocks.save,
}));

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

const RANDOM = "3f2b8c14-9d7a-4e61-8b05-c7e2a1946d30";
const CPF = { v: 1, type: "cpf", key: "52998224725" } as const;
const AMBIGUOUS_CPF = { v: 1, type: "cpf", key: "11987654374" } as const;
const AMBIGUOUS_PHONE = { v: 1, type: "phone", key: "+5511987654374" } as const;

const field = () => screen.getByLabelText<HTMLInputElement>("Chave");
const saveButton = () => screen.getByRole("button", { name: "Salvar" });
const radio = (name: string) => screen.getByRole("radio", { name });
const question = () => screen.queryByText("É CPF ou telefone?");

function open(saved?: PixKeyType) {
  useAppStore.setState({ ownPix: saved ? { kind: "ready", type: saved, hint: "***" } : { kind: "loading" } });
  render(<PixKeyDialog open onOpenChange={vi.fn()} me={me} onSaved={vi.fn()} />);
  return userEvent.setup();
}

async function expectSaved(user: UserEvent, pix: object) {
  await user.click(saveButton());
  expect(mocks.save).toHaveBeenCalledExactlyOnceWith("u1", pix);
}

function expectUnsavable() {
  expect(saveButton()).toBeDisabled();
  expect(mocks.save).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.resetAllMocks();
  useAppStore.getState().reset();
});

describe.each(["insertText", "insertCompositionText", "insertReplacementText", "insertFromPaste"])(
  "a key inserted as %s",
  (inputType) => {
    const append = (text: string) => fireEvent.input(field(), { target: { value: field().value + text }, inputType });
    const replace = (text: string) => fireEvent.input(field(), { target: { value: text }, inputType });

    it.each([
      ["a CPF with Telefone tapped", "529.982.247-25", CPF],
      ["a random key with Telefone tapped", RANDOM, { v: 1, type: "random", key: RANDOM }],
    ])("saves %s", async (_, text, pix) => {
      const user = open();
      await user.click(radio("Telefone"));
      append(text);

      await expectSaved(user, pix);
    });

    it("saves a CPF inserted into a dialog that opened on a saved phone", async () => {
      const user = open("phone");
      append("529.982.247-25");

      await expectSaved(user, CPF);
    });

    it("saves the CPF when ten of its digits are inserted and the last one typed", async () => {
      const user = open();
      await user.click(radio("CPF"));
      append("1198765437");
      expectUnsavable();
      await user.type(field(), "4");

      await expectSaved(user, AMBIGUOUS_CPF);
    });

    it("never saves a phone when the middle of a CPF is inserted", async () => {
      const user = open();
      await user.click(radio("CPF"));
      await user.type(field(), "119876");
      append("543");
      append("7");
      append("4");

      expect(radio("CPF")).toBeChecked();
      expect(field()).toHaveValue("119.876.543-74");
      await expectSaved(user, AMBIGUOUS_CPF);
    });

    it("keeps a CPF missing its leading zero in the field, unsavable", async () => {
      const user = open();
      await user.click(radio("CPF"));
      append("1234567890");

      expect(radio("CPF")).toBeChecked();
      expect(field()).toHaveValue("1234567890");
      expect(screen.getByRole("alert")).toHaveTextContent("CPF inválido. Confira os números.");
      expectUnsavable();
    });

    it("does not answer the open question with one more key", async () => {
      const user = open("phone");
      append("11987654374");
      await user.type(field(), "4");

      expect(field()).toHaveValue("119876543744");
      expectUnsavable();
    });

    it("saves a CPF inserted over a typed phone", async () => {
      const user = open();
      await user.click(radio("Telefone"));
      await user.type(field(), "11999998888");
      replace("529.982.247-25");

      expect(radio("CPF")).toBeChecked();
      await expectSaved(user, CPF);
    });

    it("asks before saving a bare number into a dialog that opened on a saved CPF", () => {
      open("cpf");
      append("11987654374");

      expect(question()).toBeInTheDocument();
      expectUnsavable();
    });

    it("saves a phone with a separated DDD into a dialog that opened on a saved CPF", async () => {
      const user = open("cpf");
      append("11 98765-4374");

      await expectSaved(user, AMBIGUOUS_PHONE);
    });

    it("asks about ten bare digits in a dialog that opened on a saved phone", () => {
      open("phone");
      append("1234567890");

      expect(question()).toBeInTheDocument();
      expect(field()).toHaveValue("1234567890");
      expectUnsavable();
    });

    it("asks again after digits are deleted and retyped while the question is open", async () => {
      const user = open("phone");
      append("11987654374");
      await user.type(field(), "{Backspace}{Backspace}");
      expect(field()).toHaveValue("119876543");
      expectUnsavable();
      await user.type(field(), "74");

      expect(field()).toHaveValue("11987654374");
      expect(question()).toBeInTheDocument();
      expectUnsavable();
    });

    it.each([
      ["Telefone", "529.982.247-25"],
      ["CPF", "ana@test.com"],
    ])("asks about a bare number once a clear key replaced the tapped %s", async (tapped, clear) => {
      const user = open();
      await user.click(radio(tapped));
      append(clear);
      replace("11987654374");

      expect(question()).toBeInTheDocument();
      expectUnsavable();
    });

    it("asks when a mistyped end turns an inserted CPF into a possible phone", async () => {
      const user = open("cpf");
      append("529982247");
      await user.type(field(), "24");

      expect(field()).toHaveValue("52998224724");
      expect(question()).toBeInTheDocument();
      expectUnsavable();
    });

    it("keeps the tapped type after the field is cleared", async () => {
      const user = open();
      await user.click(radio("CPF"));
      append("1234567890");
      await user.clear(field());
      append("11987654374");

      await expectSaved(user, AMBIGUOUS_CPF);
    });
  },
);

describe("a dialog that opened on a saved key, typed into without tapping", () => {
  it.each([
    ["cpf", "52998224725", "529.982.247-25", CPF],
    ["phone", "11999998888", "(11) 99999-8888", { v: 1, type: "phone", key: "+5511999998888" }],
    ["email", "ana@test.com", "ana@test.com", { v: 1, type: "email", key: "ana@test.com" }],
  ] as const)("saves the %s typed digit by digit", async (saved, typed, shown, pix) => {
    const user = open(saved);
    await user.type(field(), typed);

    expect(field()).toHaveValue(shown);
    await expectSaved(user, pix);
  });
});

describe("answering É CPF ou telefone?", () => {
  it.each([
    ["CPF", AMBIGUOUS_CPF],
    ["Telefone", AMBIGUOUS_PHONE],
  ])("saves what the %s button says", async (answer, pix) => {
    const user = open();
    fireEvent.input(field(), { target: { value: "11987654374" } });
    await user.click(screen.getByRole("button", { name: answer }));

    await expectSaved(user, pix);
  });

  it("takes a tap on the type already selected as the answer", async () => {
    const user = open("phone");
    fireEvent.input(field(), { target: { value: "11987654374" } });
    await user.click(radio("Telefone"));

    await expectSaved(user, AMBIGUOUS_PHONE);
  });

  it("keeps ten digits that are no CPF in the field when answered CPF", async () => {
    const user = open();
    fireEvent.input(field(), { target: { value: "1234567890" } });
    await user.click(screen.getByRole("button", { name: "CPF" }));

    expect(field()).toHaveValue("1234567890");
    expect(screen.getByRole("alert")).toHaveTextContent("CPF inválido. Confira os números.");
    expectUnsavable();
  });
});
