import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import toast from "react-hot-toast";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { generateEncryptionKeyPair } from "@/keys/infrastructure/key-wrapping";
import { generateIdentityKeyPair } from "@/keys/infrastructure/signing";
import { validateAccountBundle, type UnlockedAccount } from "@/keys/infrastructure/key-storage";
import { accountBundleBytes } from "@/keys/infrastructure/labels";
import type { AccountSecurity } from "@/keys/application/connected-devices";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import { useKeyStore } from "@/keys/application/keys-store";
import { AccountSecuritySection } from "./account-security-section";

const mocks = vi.hoisted(() => ({
  supported: vi.fn(() => true),
  load: vi.fn<() => Promise<AccountSecurity>>(),
  disconnect: vi.fn<(id: string) => Promise<void>>(),
  remove: vi.fn<(id: string) => Promise<void>>(),
  create: vi.fn(),
  removeLocal: vi.fn<(expectedUserId: string) => Promise<void>>(),
  refreshPix: vi.fn<() => Promise<void>>(),
  settleKeys: vi.fn<() => Promise<void>>(),
}));
vi.mock("@/keys/application/unlock-account", () => ({ settleAccountKeys: () => mocks.settleKeys() }));
vi.mock("@/settlements/application/keep-pix-shared", () => ({ refreshOwnPix: () => mocks.refreshPix() }));
vi.mock("@/rooms/application/keep-hosted-room-keys", () => ({
  keepHostedRoomKeys: () => Promise.resolve(),
  resealHostedRoomKeys: () => Promise.resolve(),
}));
vi.mock("@/keys/infrastructure/passkey", () => ({ supportsPasskeyBackup: () => mocks.supported() }));
vi.mock("@/keys/application/connected-devices", () => ({
  loadAccountSecurity: () => mocks.load(),
  disconnectDevice: (id: string) => mocks.disconnect(id),
}));
vi.mock("@/keys/application/back-up-account", () => ({
  removePasskeyBackup: (id: string) => mocks.remove(id),
  createPasskeyBackup: () => mocks.create(),
}));
vi.mock("@/shared/device/haptics", () => ({ haptics: { tap: vi.fn(), impact: vi.fn(), error: vi.fn() } }));
vi.mock("@/account/application/sign-in-listener", () => ({
  removeLocalAccountKeys: (expectedUserId: string) => mocks.removeLocal(expectedUserId),
}));
vi.mock("react-hot-toast", () => ({ default: { error: vi.fn() } }));

const ME = { id: "11111111-1111-4111-8111-111111111111", handle: "ana" };
const SEEN = "2026-11-26T12:00:00.000Z";
const THIS_PHONE = { id: "d-1", label: "Celular", lastSeenAt: SEEN, current: true };
const OTHER_PHONE = { id: "d-2", label: "Celular", lastSeenAt: SEEN, current: false };
const BACKUP = { id: "b-1", createdAt: SEEN };

let account: UnlockedAccount;

beforeAll(async () => {
  const [identity, encryption] = await Promise.all([generateIdentityKeyPair(), generateEncryptionKeyPair()]);
  account = await validateAccountBundle(
    accountBundleBytes(ME.id, 1, identity.privatePkcs8, encryption.privatePkcs8, new Uint8Array(32).fill(7)),
  );
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.supported.mockReturnValue(true);
  mocks.load.mockResolvedValue({ backups: [BACKUP], devices: [THIS_PHONE, OTHER_PHONE] });
  mocks.removeLocal.mockResolvedValue(undefined);
  mocks.refreshPix.mockResolvedValue(undefined);
  mocks.settleKeys.mockResolvedValue(undefined);
  useKeyStore.getState().reset();
  useKeyStore.setState({ status: "ready", userId: ME.id, account });
});

describe("AccountSecuritySection", () => {
  it("renders nothing and reads nothing until this account's keys are ready", () => {
    useKeyStore.setState({ status: "needs_unlock", account: null });
    const { container } = render(<AccountSecuritySection user={ME} />);
    expect(container).toBeEmptyDOMElement();
    expect(mocks.load).not.toHaveBeenCalled();
  });

  it("holds its place while the keys are still being opened", async () => {
    mocks.settleKeys.mockReturnValue(new Promise(() => {}));
    useKeyStore.setState({ status: "unknown", account: null });
    render(<AccountSecuritySection user={ME} />);
    expect(screen.getByRole("status", { name: "Carregando segurança" })).toBeInTheDocument();
    expect(mocks.load).not.toHaveBeenCalled();

    act(() => useKeyStore.setState({ status: "ready", account }));
    expect(screen.getByRole("status", { name: "Carregando segurança" })).toBeInTheDocument();
    expect(await screen.findByText("Este aparelho")).toBeInTheDocument();
  });

  it.each([
    ["ends", () => Promise.resolve()],
    ["fails", () => Promise.reject(new RequestError("unauthenticated"))],
  ])("leaves once a check of the keys %s without opening them", async (_how, check) => {
    mocks.settleKeys.mockImplementation(check);
    useKeyStore.setState({ status: "unknown", account: null });
    const { container } = render(<AccountSecuritySection user={ME} />);
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it("reads the inventory again after a failed load", async () => {
    mocks.load.mockRejectedValueOnce(new RequestError("network"));
    const user = userEvent.setup();
    render(<AccountSecuritySection user={ME} />);

    await user.click(await screen.findByRole("button", { name: "Tentar novamente" }));

    expect(await screen.findByRole("button", { name: "Desconectar Celular" })).toBeEnabled();
    expect(mocks.load).toHaveBeenCalledTimes(2);
  });

  it("shows devices and the platform note without an add prompt in the native app", async () => {
    mocks.supported.mockReturnValue(false);
    render(<AccountSecuritySection user={ME} />);

    expect(await screen.findByText("Este aparelho")).toBeInTheDocument();
    expect(screen.getByText(/só pode ser criada no Dividimos pelo navegador/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Adicionar/ })).not.toBeInTheDocument();
  });

  it("disconnects the other device by its server id, returning focus on cancel and re-reading after", async () => {
    const done = Promise.withResolvers<void>();
    mocks.disconnect.mockReturnValue(done.promise);
    const user = userEvent.setup();
    render(<AccountSecuritySection user={ME} />);

    const disconnect = await screen.findByRole("button", { name: "Desconectar Celular" });
    expect(screen.getAllByRole("button", { name: /Desconectar/ })).toHaveLength(1);
    await user.click(disconnect);
    await user.click(screen.getByRole("button", { name: "Cancelar" }));
    await waitFor(() => expect(disconnect).toHaveFocus());
    expect(mocks.disconnect).not.toHaveBeenCalled();

    await user.click(disconnect);
    await user.click(screen.getByRole("button", { name: "Desconectar" }));
    expect(mocks.disconnect).toHaveBeenCalledWith("d-2");
    expect(screen.getByRole("button", { name: "Desconectando Celular" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Remover chave de acesso" })).toBeDisabled();

    mocks.load.mockResolvedValue({ backups: [], devices: [THIS_PHONE] });
    await act(async () => done.resolve());

    expect(await screen.findByText("Sem backup")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Desconectar/ })).not.toBeInTheDocument();
    expect(mocks.load).toHaveBeenCalledTimes(2);
  });

  it("keeps the device on screen as disconnecting until its last step, while the account keys change", async () => {
    const lastStep = Promise.withResolvers<void>();
    mocks.disconnect.mockReturnValue(lastStep.promise);
    const user = userEvent.setup();
    render(<AccountSecuritySection user={ME} />);
    await user.click(await screen.findByRole("button", { name: "Desconectar Celular" }));
    await user.click(screen.getByRole("button", { name: "Desconectar" }));
    mocks.load.mockResolvedValue({ backups: [], devices: [THIS_PHONE] });

    act(() => useKeyStore.setState({ status: "unknown", account: null }));
    expect(screen.getByRole("button", { name: "Desconectando Celular" })).toBeDisabled();

    await act(async () => useKeyStore.setState({ status: "ready", account: { ...account, generation: 2 } }));
    expect(screen.getByRole("button", { name: "Desconectando Celular" })).toBeDisabled();
    expect(mocks.load).toHaveBeenCalledTimes(1);

    await act(async () => lastStep.resolve());
    expect(await screen.findByText("Sem backup")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Desconectando/ })).not.toBeInTheDocument();
    expect(mocks.refreshPix).toHaveBeenCalledTimes(2);
  });

  it("explains a refused disconnect and re-reads the actual inventory", async () => {
    mocks.disconnect.mockRejectedValue(new RequestError("device_disconnect_pending"));
    const user = userEvent.setup();
    render(<AccountSecuritySection user={ME} />);

    await user.click(await screen.findByRole("button", { name: "Desconectar Celular" }));
    await user.click(screen.getByRole("button", { name: "Desconectar" }));

    expect(await screen.findByText(/Ainda não deu para confirmar a desconexão/)).toBeInTheDocument();
    await waitFor(() => expect(mocks.load).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("button", { name: "Desconectar Celular" })).toBeEnabled();
  });

  it("removes a backup after confirming and reads the list again", async () => {
    mocks.remove.mockResolvedValue();
    const user = userEvent.setup();
    render(<AccountSecuritySection user={ME} />);

    await user.click(await screen.findByRole("button", { name: "Remover chave de acesso" }));
    mocks.load.mockResolvedValue({ backups: [], devices: [THIS_PHONE, OTHER_PHONE] });
    await user.click(screen.getByRole("button", { name: "Remover" }));

    expect(mocks.remove).toHaveBeenCalledWith("b-1");
    expect(await screen.findByText("Sem backup")).toBeInTheDocument();
  });

  it("cancels local key removal without invoking it or touching the unlocked account", async () => {
    const user = userEvent.setup();
    render(<AccountSecuritySection user={ME} />);

    await user.click(await screen.findByRole("button", { name: "Remover chaves deste aparelho" }));
    await user.click(screen.getByRole("button", { name: "Cancelar" }));

    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Remover chaves e sair" })).not.toBeInTheDocument(),
    );
    expect(mocks.removeLocal).not.toHaveBeenCalled();
    expect(useKeyStore.getState().account).toBe(account);
  });

  it("removes only the signed-in account's local keys after confirming", async () => {
    const user = userEvent.setup();
    render(<AccountSecuritySection user={ME} />);

    await user.click(await screen.findByRole("button", { name: "Remover chaves deste aparelho" }));
    expect(mocks.removeLocal).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Remover chaves e sair" }));

    expect(mocks.removeLocal).toHaveBeenCalledOnce();
    expect(mocks.removeLocal).toHaveBeenCalledWith(ME.id);
  });

  it("ignores a repeated confirm while the removal is in flight", async () => {
    const done = Promise.withResolvers<void>();
    mocks.removeLocal.mockReturnValue(done.promise);
    const user = userEvent.setup();
    render(<AccountSecuritySection user={ME} />);

    await user.click(await screen.findByRole("button", { name: "Remover chaves deste aparelho" }));
    await user.click(screen.getByRole("button", { name: "Remover chaves e sair" }));
    expect(screen.getByRole("button", { name: "Removendo…" })).toHaveAttribute("aria-disabled", "true");
    await user.click(screen.getByRole("button", { name: "Removendo…" }));

    expect(mocks.removeLocal).toHaveBeenCalledOnce();
    await act(async () => done.resolve());
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("shows a failed removal in the section alert while this account is still unlocked", async () => {
    const failure = new RequestError("network");
    mocks.removeLocal.mockRejectedValueOnce(failure);
    const user = userEvent.setup();
    render(<AccountSecuritySection user={ME} />);

    await user.click(await screen.findByRole("button", { name: "Remover chaves deste aparelho" }));
    await user.click(screen.getByRole("button", { name: "Remover chaves e sair" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(requestErrorMessage(failure));
    expect(toast.error).not.toHaveBeenCalled();
    expect(useKeyStore.getState().account).toBe(account);
  });

  it("sends a failed removal after sign-out to the root toast instead of the section", async () => {
    const failure = new Error("vault");
    mocks.removeLocal.mockImplementationOnce(async () => {
      useKeyStore.getState().reset();
      throw failure;
    });
    const user = userEvent.setup();
    render(<AccountSecuritySection user={ME} />);

    await user.click(await screen.findByRole("button", { name: "Remover chaves deste aparelho" }));
    await user.click(screen.getByRole("button", { name: "Remover chaves e sair" }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(requestErrorMessage(failure)));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
