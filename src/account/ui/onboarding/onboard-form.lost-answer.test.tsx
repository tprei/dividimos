import { resetKeysTest, useLocalAccount as openLocalAccount } from "@/test/keys-test-support";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { correctOnboarding } from "@/account/application/correct-onboarding";
import { useKeyStore } from "@/keys/application/keys-store";
import type { Me } from "@/people/domain/person";
import type { PixVaultV1 } from "@/settlements/domain/pix-key";
import { openOwnPix, sealOwnPix } from "@/settlements/infrastructure/pix-key-format";
import { rpc, rpcVoid } from "@/shared/backend/rpc";
import { startNewSession } from "@/shared/backend/session";
import { fromPgBytea, toPgBytea } from "@/shared/kernel/bytes";
import { RequestError } from "@/shared/kernel/request-error";
import { ME } from "@/test/keys-test-fixtures";
import { OnboardVaultForm } from "./onboard-form-vault";

const mocks = vi.hoisted(() => ({ replace: vi.fn(), toastError: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: mocks.replace }) }));
vi.mock("react-hot-toast", () => ({ default: { error: mocks.toastError } }));
vi.mock("@/account/application/sign-in-listener", () => ({ attachAuthListener: () => () => {} }));
vi.mock("@/account/application/delete-account", () => ({ deleteAccount: vi.fn() }));
vi.mock("@/groups/application/find-person", () => ({ findPersonByHandle: async () => null }));

const INVITE = "/join/7Qk2mXw9RtLp4VbN8sYd1HfGc6JzUe3A?handoff=1";
const SAVE_FAILED = "Não foi possível salvar sua conta. Tente novamente.";

const me: Me = {
  id: ME,
  handle: "iracema_d",
  name: "Iracema Duarte",
  avatarUrl: null,
  isBot: false,
  email: "iracema@example.com",
  onboarded: false,
  notificationPreferences: {},
};

let stored: { name: string; handle: string; pixCt: string | null; onboarded: boolean };
let answersToLose: string[];
let pixRead: Promise<void> | null;
let pixWrite: Promise<void> | null;
let sent: string[];

type OnboardingArgs = { p_name: string; p_handle: string; p_pix_ct: string | null };
type Args = OnboardingArgs & { p_ct: string; p_owner_id: string; p_expected_ct: string | null };
type ProfileArgs = { p_name?: string; p_handle?: string };

function serve(name: string, args: Args): unknown {
  sent.push(name);
  switch (name) {
    case "get_account_keys":
      return [];
    case "register_account_keys":
      return { generation: 1, deviceId: "55555555-5555-4555-8555-555555555555" };
    case "complete_onboarding":
      if (stored.onboarded) return { kind: "already_completed" };
      stored = { name: args.p_name, handle: args.p_handle, pixCt: args.p_pix_ct ?? stored.pixCt, onboarded: true };
      return { kind: "completed" };
    case "update_profile": {
      const { p_name, p_handle }: ProfileArgs = args;
      if (p_handle === "bia") throw new RequestError("handle_taken");
      stored = { ...stored, name: p_name ?? stored.name, handle: p_handle ?? stored.handle };
      return { ...me, name: stored.name, handle: stored.handle, onboarded: true };
    }
    case "get_my_pix":
      return { ct: stored.pixCt };
    case "put_my_pix":
      if (args.p_owner_id !== ME) throw new RequestError("unauthenticated");
      if (args.p_expected_ct !== stored.pixCt) throw new RequestError("pix_changed");
      stored = { ...stored, pixCt: args.p_ct };
      return null;
    default:
      throw new Error(`unexpected rpc: ${name}`);
  }
}

function answer(name: string, args: unknown): unknown {
  const reply = serve(name, args as Args);
  if (name === answersToLose[0]) {
    answersToLose.shift();
    throw new RequestError("network");
  }
  return reply;
}

async function storedPix(): Promise<PixVaultV1 | null> {
  const { account } = useKeyStore.getState();
  if (stored.pixCt === null || account === null) return null;
  return openOwnPix(account, fromPgBytea(stored.pixCt));
}

beforeEach(async () => {
  await resetKeysTest();
  mocks.replace.mockReset();
  mocks.toastError.mockReset();
  stored = { name: me.name, handle: me.handle, pixCt: null, onboarded: false };
  answersToLose = ["complete_onboarding"];
  pixRead = null;
  pixWrite = null;
  sent = [];
  vi.mocked(rpc).mockImplementation(async (name, args, decode) => {
    if (name === "get_my_pix") await pixRead;
    const decoded = decode(answer(name, args));
    if (!decoded.ok) throw new RequestError("invalid_wire");
    return decoded.value;
  });
  vi.mocked(rpcVoid).mockImplementation(async (name, args) => {
    await pixWrite;
    answer(name, args);
  });
});

async function openPixStep(): Promise<UserEvent> {
  const user = userEvent.setup();
  render(<OnboardVaultForm me={me} next={INVITE} />);
  await user.click(screen.getByRole("button", { name: "Continuar" }));
  await screen.findByRole("heading", { name: "Sua chave Pix" });
  return user;
}

async function typePhone(user: UserEvent, digits: string) {
  await user.click(screen.getByRole("radio", { name: "Telefone" }));
  const field = screen.getByRole("textbox", { name: "Chave" });
  await user.clear(field);
  await user.type(field, digits);
}

async function changeProfile(user: UserEvent, values: { name: string; handle: string }) {
  await user.click(screen.getByRole("button", { name: "Voltar" }));
  const name = await screen.findByRole("textbox", { name: "Nome" });
  await user.clear(name);
  await user.type(name, values.name);
  const handle = screen.getByRole("textbox", { name: "Handle" });
  await user.clear(handle);
  await user.type(handle, values.handle);
  await waitFor(() => expect(screen.getByRole("button", { name: "Continuar" })).toBeEnabled(), { timeout: 3000 });
  await user.click(screen.getByRole("button", { name: "Continuar" }));
  await screen.findByRole("heading", { name: "Sua chave Pix" });
}

const start = () => screen.getByRole("button", { name: "Começar a usar" });
const skip = () => screen.getByRole("button", { name: "Pular por agora" });

describe("signing up from an invite after a save was stored but its answer was lost", () => {
  it("keeps the corrected Pix key", async () => {
    const user = await openPixStep();
    await typePhone(user, "11981234576");
    await user.click(start());
    expect(await screen.findByText(SAVE_FAILED)).toBeInTheDocument();
    expect(await storedPix()).toEqual({ v: 1, type: "phone", key: "+5511981234576" });

    await typePhone(user, "11981234567");
    await user.click(start());

    await waitFor(() => expect(mocks.replace).toHaveBeenCalledExactlyOnceWith(INVITE));
    expect(await storedPix()).toEqual({ v: 1, type: "phone", key: "+5511981234567" });
  });

  it("stays on the form, saving, until the corrected key is stored", async () => {
    const write = Promise.withResolvers<void>();
    pixWrite = write.promise;
    const user = await openPixStep();
    await typePhone(user, "11981234576");
    await user.click(start());
    await screen.findByText(SAVE_FAILED);

    await typePhone(user, "11981234567");
    await user.click(start());
    await waitFor(() => expect(sent.filter((name) => name === "complete_onboarding")).toHaveLength(2));
    expect(screen.getByRole("button", { name: "Salvando…" })).toBeDisabled();
    expect(skip()).toBeDisabled();
    expect(mocks.replace).not.toHaveBeenCalled();

    write.resolve();
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledExactlyOnceWith(INVITE));
    expect(await storedPix()).toEqual({ v: 1, type: "phone", key: "+5511981234567" });
  });

  it("leaves a Pix key saved from another tab alone and says so", async () => {
    const user = await openPixStep();
    await typePhone(user, "11981234576");
    await user.click(start());
    await screen.findByText(SAVE_FAILED);
    const { account } = useKeyStore.getState();
    if (account === null) throw new Error("the account is locked");
    const ct = await sealOwnPix(account, { v: 1, type: "phone", key: "+5521998765432" });
    stored = { ...stored, pixCt: toPgBytea(ct) };

    await typePhone(user, "11981234567");
    await user.click(start());

    await waitFor(() => expect(mocks.replace).toHaveBeenCalledExactlyOnceWith(INVITE));
    expect(await storedPix()).toEqual({ v: 1, type: "phone", key: "+5521998765432" });
    expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith(
      "Sua chave Pix mudou em outro aparelho. Confira no seu perfil.",
    );
  });

  it.each([
    ["one saved on another device stays, and the form says so", "+5521998765432", "+5521998765432", true],
    ["one this sign-up sent before is corrected", "+5511981234576", "+5511981234567", false],
  ])("judges a key that lands between the check and the save: %s", async (_what, landing, kept, isToldSo) => {
    const write = Promise.withResolvers<void>();
    pixWrite = write.promise;
    const user = await openPixStep();
    await typePhone(user, "11981234576");
    await user.click(start());
    await screen.findByText(SAVE_FAILED);

    await typePhone(user, "11981234567");
    await user.click(start());
    await waitFor(() => expect(vi.mocked(rpcVoid)).toHaveBeenCalledTimes(1));
    const { account } = useKeyStore.getState();
    if (account === null) throw new Error("the account is locked");
    stored = { ...stored, pixCt: toPgBytea(await sealOwnPix(account, { v: 1, type: "phone", key: landing })) };
    write.resolve();

    await waitFor(() => expect(mocks.replace).toHaveBeenCalledExactlyOnceWith(INVITE));
    expect(await storedPix()).toEqual({ v: 1, type: "phone", key: kept });
    expect(mocks.toastError.mock.calls).toEqual(
      isToldSo ? [["Sua chave Pix mudou em outro aparelho. Confira no seu perfil."]] : [],
    );
  });

  it("keeps a Pix key typed after the skip that lost its answer", async () => {
    const user = await openPixStep();
    await user.click(skip());
    expect(await screen.findByText(SAVE_FAILED)).toBeInTheDocument();

    await typePhone(user, "11981234567");
    await user.click(start());

    await waitFor(() => expect(mocks.replace).toHaveBeenCalledExactlyOnceWith(INVITE));
    expect(await storedPix()).toEqual({ v: 1, type: "phone", key: "+5511981234567" });
  });

  it("keeps the corrected name and @, and a skip leaves the stored Pix key alone", async () => {
    const user = await openPixStep();
    await typePhone(user, "11981234567");
    await user.click(start());
    await screen.findByText(SAVE_FAILED);

    await changeProfile(user, { name: "Iracema Duarte Lima", handle: "iracema_lima" });
    await user.click(skip());

    await waitFor(() => expect(mocks.replace).toHaveBeenCalledExactlyOnceWith(INVITE));
    expect(stored).toMatchObject({ name: "Iracema Duarte Lima", handle: "iracema_lima" });
    expect(await storedPix()).toEqual({ v: 1, type: "phone", key: "+5511981234567" });
  });

  it("brings back the first name when the correction was stored and lost its answer too", async () => {
    answersToLose = ["complete_onboarding", "update_profile"];
    const user = await openPixStep();
    await user.click(skip());
    await screen.findByText(SAVE_FAILED);
    await changeProfile(user, { name: "Iracema Lima", handle: "iracema_lima" });
    await user.click(skip());
    await screen.findByText(SAVE_FAILED);
    expect(stored).toMatchObject({ name: "Iracema Lima", handle: "iracema_lima" });
    await changeProfile(user, { name: "Iracema Duarte", handle: "iracema_d" });
    await user.click(skip());

    await waitFor(() => expect(mocks.replace).toHaveBeenCalledExactlyOnceWith(INVITE));
    expect(stored).toMatchObject({ name: "Iracema Duarte", handle: "iracema_d" });
  });

  it("leaves an @ changed on another phone alone when only the name is corrected", async () => {
    const user = await openPixStep();
    await user.click(skip());
    await screen.findByText(SAVE_FAILED);
    stored = { ...stored, handle: "iracema_outro" };

    await changeProfile(user, { name: "Iracema Lima", handle: "iracema_d" });
    await user.click(skip());

    await waitFor(() => expect(mocks.replace).toHaveBeenCalledExactlyOnceWith(INVITE));
    expect(stored).toMatchObject({ name: "Iracema Lima", handle: "iracema_outro" });
  });

  it("goes back to the profile when the corrected @ is taken", async () => {
    const user = await openPixStep();
    await user.click(skip());
    await screen.findByText(SAVE_FAILED);

    await changeProfile(user, { name: "Iracema Duarte", handle: "bia" });
    await user.click(skip());

    expect(await screen.findByText("Handle já em uso. Escolha outro.")).toBeInTheDocument();
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(stored.handle).toBe("iracema_d");
  });

  it("sends nothing more when the same answers are saved again", async () => {
    const user = await openPixStep();
    await user.click(skip());
    await screen.findByText(SAVE_FAILED);
    await user.click(skip());

    await waitFor(() => expect(mocks.replace).toHaveBeenCalledExactlyOnceWith(INVITE));
    expect(sent).toEqual(["complete_onboarding", "complete_onboarding"]);
  });
});

it("leaves the Pix key of the account that signed in meanwhile alone", async () => {
  await openLocalAccount();
  const read = Promise.withResolvers<void>();
  pixRead = read.promise;
  const profile = { name: me.name, handle: me.handle };
  const corrected: PixVaultV1 = { v: 1, type: "phone", key: "+5511981234567" };
  const correction = correctOnboarding({ ...profile, pix: corrected }, [{ ...profile, pix: null }]);

  startNewSession();
  read.resolve();

  await expect(correction).rejects.toMatchObject({ code: "unauthenticated" });
  expect(sent).toEqual(["get_my_pix"]);
});

it("leaves an account finished on another phone as it is", async () => {
  answersToLose = [];
  stored = { name: "Iracema Lima", handle: "iracema_lima", pixCt: null, onboarded: true };
  const user = await openPixStep();
  await user.click(skip());

  await waitFor(() => expect(mocks.replace).toHaveBeenCalledExactlyOnceWith(INVITE));
  expect(stored).toMatchObject({ name: "Iracema Lima", handle: "iracema_lima" });
  expect(sent).toEqual(["complete_onboarding"]);
});
