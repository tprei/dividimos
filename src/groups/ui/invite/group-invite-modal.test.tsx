import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { qrShape } from "@/shared/ui/qr-shape";
import toast from "react-hot-toast";
import { runBackHandlers } from "@/shared/device/back-handler";
import { GroupInviteModal } from "./group-invite-modal";
import {
  createInviteLink,
  deactivateInviteLink,
  type CreatedInviteLink,
} from "@/groups/application/share-invite-link";
import { useAppStore } from "@/store/app-store";
import { useKeyStore } from "@/keys/application/keys-store";
import type { Me } from "@/people/domain/person";
import {
  isContactPickerSupported,
  pickContacts,
} from "@/people/infrastructure/phone-contacts";
import { keyedWhatsAppUsesShareSheet, shareKeyedLinkToWhatsApp, type KeyedWhatsAppOutcome } from "@/shared/device/share";
import type * as QrModule from "@/shared/ui/qr-shape";

vi.mock("@/shared/ui/qr-shape", async (importOriginal) => ({
  ...(await importOriginal<typeof QrModule>()),
  qrShape: vi.fn(() => Promise.resolve({ size: 21, path: "M0 0h7v1H0z" })),
}));

vi.mock("react-hot-toast", () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/groups/application/share-invite-link", () => ({
  createInviteLink: vi.fn(),
  deactivateInviteLink: vi.fn(),
}));

vi.mock("@/people/infrastructure/phone-contacts", () => ({
  isContactPickerSupported: vi.fn(() => false),
  pickContacts: vi.fn(),
}));
vi.mock("@/shared/device/whatsapp-link", () => ({
  buildWhatsAppLink: vi.fn((text: string) => `https://wa.me?text=${encodeURIComponent(text)}`),
}));

vi.mock("@/shared/device/share", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  keyedWhatsAppUsesShareSheet: vi.fn(),
  shareKeyedLinkToWhatsApp: vi.fn(),
}));

const groupId = "g1";
const groupName = "Viagem";

beforeEach(() => {
  vi.clearAllMocks();
  useAppStore.setState({ me: ME });
  useKeyStore.setState({ groupEpochs: { [groupId]: 1 } });
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: vi.fn().mockResolvedValue(undefined),
    },
  });
  vi.spyOn(window, "open").mockImplementation(() => null);
  vi.mocked(keyedWhatsAppUsesShareSheet).mockReturnValue(false);
});

const LINK_KEY = "A".repeat(43);
const keyedLink = {
  groupId, token: "tok123", expiresAt: null, maxUses: null, linkKey: LINK_KEY, sealedAt: { groupId, epoch: 1 },
};
const ME: Me = {
  id: "user-me",
  handle: "me_user",
  name: "Eu Mesmo",
  avatarUrl: null,
  isBot: false,
  email: "me@example.com",
  onboarded: true,
  notificationPreferences: { expenses: true, settlements: true, nudges: true },
};

/** Opens the modal and loads contacts through the picker, as a user would. */
async function renderWithContacts(contacts: { name: string; phone: string }[]) {
  vi.mocked(createInviteLink).mockResolvedValue(keyedLink);
  vi.mocked(isContactPickerSupported).mockReturnValue(true);
  vi.mocked(pickContacts).mockResolvedValue({ status: "ok", contacts });

  render(
    <GroupInviteModal open={true} onClose={vi.fn()} groupId={groupId} groupName={groupName} />,
  );

  await waitFor(() => {
    expect(screen.getByText("Desativar link")).toBeInTheDocument();
  });
  await userEvent.click(screen.getByRole("button", { name: "Escolher dos contatos" }));
  await screen.findByText(contacts[0].name);
}

describe("GroupInviteModal", () => {
  it("renders nothing when open is false", () => {
    const { container } = render(
      <GroupInviteModal
        open={false}
        onClose={vi.fn()}
        groupId={groupId}
        groupName={groupName}
      />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("generates an invite link and draws the QR code on open", async () => {
    const { promise, resolve } = Promise.withResolvers<CreatedInviteLink>();

    vi.mocked(createInviteLink).mockReturnValue(promise);

    render(
      <GroupInviteModal
        open={true}
        onClose={vi.fn()}
        groupId={groupId}
        groupName={groupName}
      />,
    );

    expect(screen.getByText("Gerando link...")).toBeInTheDocument();

    resolve(keyedLink);

    await waitFor(() => {
      expect(createInviteLink).toHaveBeenCalledWith(
        groupId,
        expect.any(String),
        null,
      );
      const [, expiresAt] = vi.mocked(createInviteLink).mock.calls[0];
      expect(Date.parse(expiresAt as string)).toBeGreaterThan(Date.now());
      expect(qrShape).toHaveBeenCalledWith(`${window.location.origin}/join/tok123#${LINK_KEY}`);
    });
  });

  it("shows a QR skeleton until the invite QR is drawn", async () => {
    vi.mocked(createInviteLink).mockResolvedValue(keyedLink);
    vi.mocked(qrShape).mockReturnValueOnce(new Promise<never>(() => {}));

    render(
      <GroupInviteModal
        open={true}
        onClose={vi.fn()}
        groupId={groupId}
        groupName={groupName}
      />,
    );

    expect(await screen.findByRole("status", { name: "Gerando QR code" })).toBeInTheDocument();
  });

  it("copies the invite link to the clipboard", async () => {
    vi.mocked(createInviteLink).mockResolvedValue(keyedLink);

    render(
      <GroupInviteModal
        open={true}
        onClose={vi.fn()}
        groupId={groupId}
        groupName={groupName}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("Desativar link")).toBeInTheDocument();
    });

    await userEvent.click(screen.getByRole("button", { name: "Copiar link" }));

    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      `${window.location.origin}/join/tok123#${LINK_KEY}`,
    );
  });

  it("deactivates the link and allows generating a new one", async () => {
    vi.mocked(createInviteLink).mockResolvedValue(keyedLink);
    vi.mocked(deactivateInviteLink).mockResolvedValue(undefined);

    render(
      <GroupInviteModal
        open={true}
        onClose={vi.fn()}
        groupId={groupId}
        groupName={groupName}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("Desativar link")).toBeInTheDocument();
    });

    await userEvent.click(screen.getByRole("button", { name: "Desativar link" }));

    await waitFor(() => {
      expect(deactivateInviteLink).toHaveBeenCalledWith(groupId);
      expect(toast.success).toHaveBeenCalledWith("Link desativado");
      expect(screen.getByText("Gerar novo link")).toBeInTheDocument();
    });

    // Clica em gerar novo link
    vi.mocked(createInviteLink).mockResolvedValueOnce(keyedLink);

    await userEvent.click(screen.getByRole("button", { name: "Gerar novo link" }));

    await waitFor(() => {
      expect(createInviteLink).toHaveBeenCalledTimes(2);
      expect(screen.getByText("Desativar link")).toBeInTheDocument();
    });
  });

  it("hides the QR and asks for a new link once the group's key rotated past the seal", async () => {
    vi.mocked(createInviteLink).mockResolvedValue(keyedLink);
    render(<GroupInviteModal open={true} onClose={vi.fn()} groupId={groupId} groupName={groupName} />);
    await screen.findByText("Desativar link");

    useKeyStore.setState({ groupEpochs: { [groupId]: 2 } });

    expect(await screen.findByText("Este link não pode mais ser usado aqui. Gere um novo para compartilhar.")).toBeInTheDocument();
    expect(screen.queryByText("Desativar link")).not.toBeInTheDocument();
  });

  it("clears the issued link when the signed-in account changes", async () => {
    vi.mocked(createInviteLink).mockResolvedValue(keyedLink);
    render(<GroupInviteModal open={true} onClose={vi.fn()} groupId={groupId} groupName={groupName} />);
    await screen.findByText("Desativar link");

    useAppStore.setState({ me: { ...ME, id: "user-b" } });

    expect(await screen.findByText("Este link não pode mais ser usado aqui. Gere um novo para compartilhar.")).toBeInTheDocument();
    expect(screen.queryByText("Desativar link")).not.toBeInTheDocument();
  });

  it("shows an error message when link creation fails", async () => {
    vi.mocked(createInviteLink).mockRejectedValueOnce(new Error("network"));

    render(
      <GroupInviteModal
        open={true}
        onClose={vi.fn()}
        groupId={groupId}
        groupName={groupName}
      />,
    );

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalled();
      expect(screen.getByText("Gerar novo link")).toBeInTheDocument();
    });
  });

  it("closes on hardware Back instead of navigating away", async () => {
    const onClose = vi.fn();
    vi.mocked(createInviteLink).mockResolvedValue(keyedLink);

    const { rerender, unmount } = render(
      <GroupInviteModal open={true} onClose={onClose} groupId={groupId} groupName={groupName} />,
    );

    await waitFor(() => {
      expect(screen.getByText("Desativar link")).toBeInTheDocument();
    });

    // true means the app consumed Back; false would let it navigate.
    expect(runBackHandlers()).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);

    // A closed modal leaves nothing registered.
    rerender(
      <GroupInviteModal open={false} onClose={onClose} groupId={groupId} groupName={groupName} />,
    );
    expect(runBackHandlers()).toBe(false);

    rerender(
      <GroupInviteModal open={true} onClose={onClose} groupId={groupId} groupName={groupName} />,
    );
    expect(runBackHandlers()).toBe(true);

    unmount();
    expect(runBackHandlers()).toBe(false);
  });

  it("sends a keyed link through the platform router, never in a WhatsApp text URL", async () => {
    vi.mocked(createInviteLink).mockResolvedValue(keyedLink);
    vi.mocked(shareKeyedLinkToWhatsApp).mockResolvedValue("copied");
    render(<GroupInviteModal open={true} onClose={vi.fn()} groupId={groupId} groupName={groupName} />);
    await screen.findByText("Desativar link");

    await userEvent.click(screen.getByRole("button", { name: "Enviar pelo WhatsApp" }));

    expect(shareKeyedLinkToWhatsApp).toHaveBeenCalledWith({
      message: `Entre no grupo "${groupName}" no Dividimos!`,
      url: `${window.location.origin}/join/tok123#${LINK_KEY}`,
    });
    expect(window.open).not.toHaveBeenCalled();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Mensagem copiada, é só colar no WhatsApp"));
  });

  it("opens a keyed link one contact at a time and marks the contact once its chat opened", async () => {
    vi.mocked(shareKeyedLinkToWhatsApp).mockResolvedValue("copied");
    await renderWithContacts(
      [{ name: "Ana", phone: "+5511999999999" }, { name: "Bruno", phone: "+5522888888888" }],
    );

    await userEvent.click(screen.getAllByRole("button", { name: "Enviar" })[0]);

    expect(shareKeyedLinkToWhatsApp).toHaveBeenCalledWith({
      message: `Entre no grupo "${groupName}" no Dividimos!`,
      url: `${window.location.origin}/join/tok123#${LINK_KEY}`,
      phone: "+5511999999999",
    });
    expect(await screen.findByText("Aberto")).toBeInTheDocument();
    expect(window.open).not.toHaveBeenCalled();
  });

  it("labels a keyed contact Compartilhar on a phone browser and keeps it after the share sheet", async () => {
    vi.mocked(keyedWhatsAppUsesShareSheet).mockReturnValue(true);
    vi.mocked(shareKeyedLinkToWhatsApp).mockResolvedValue("shared");
    await renderWithContacts([{ name: "Ana", phone: "+5511999999999" }]);

    await userEvent.click(screen.getByRole("button", { name: "Compartilhar" }));

    expect(shareKeyedLinkToWhatsApp).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Aberto")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Compartilhar" })).toBeInTheDocument();
  });

  it("keeps a keyed contact retryable when the share does not open WhatsApp", async () => {
    vi.mocked(shareKeyedLinkToWhatsApp).mockResolvedValueOnce("popup_blocked").mockResolvedValueOnce("dispatched");
    await renderWithContacts([{ name: "Ana", phone: "+5511999999999" }]);

    await userEvent.click(screen.getByRole("button", { name: "Enviar" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Não foi possível abrir o WhatsApp. Tente novamente."));
    expect(screen.queryByText("Aberto")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Enviar" }));
    expect(await screen.findByText("Aberto")).toBeInTheDocument();
  });

  it("clears a pending keyed share when the modal closes and reopens", async () => {
    const hung = Promise.withResolvers<KeyedWhatsAppOutcome>();
    vi.mocked(createInviteLink).mockResolvedValue(keyedLink);
    vi.mocked(shareKeyedLinkToWhatsApp).mockReturnValueOnce(hung.promise).mockResolvedValueOnce("copied");
    const { rerender } = render(
      <GroupInviteModal open={true} onClose={vi.fn()} groupId={groupId} groupName={groupName} />,
    );
    await screen.findByText("Desativar link");

    await userEvent.click(screen.getByRole("button", { name: "Enviar pelo WhatsApp" }));
    rerender(<GroupInviteModal open={false} onClose={vi.fn()} groupId={groupId} groupName={groupName} />);
    rerender(<GroupInviteModal open={true} onClose={vi.fn()} groupId={groupId} groupName={groupName} />);
    await screen.findByText("Desativar link");

    hung.resolve("clipboard_failed");
    await userEvent.click(screen.getByRole("button", { name: "Enviar pelo WhatsApp" }));

    expect(shareKeyedLinkToWhatsApp).toHaveBeenCalledTimes(2);
    expect(toast.error).not.toHaveBeenCalled();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Mensagem copiada, é só colar no WhatsApp"));
  });
});
