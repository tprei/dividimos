import { RequestError } from "@/shared/kernel/request-error";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { qrShape } from "@/shared/ui/qr-shape";
import toast from "react-hot-toast";
import { runBackHandlers } from "@/shared/device/back-handler";
import { GroupInviteModal } from "./group-invite-modal";
import {
  createInviteLink,
  deactivateInviteLink,
  savedInviteLink,
  type CreatedInviteLink,
} from "@/groups/application/share-invite-link";
import { useAppStore } from "@/store/app-store";
import { useKeyStore } from "@/keys/application/keys-store";
import type { Me } from "@/people/domain/person";
import { isContactPickerSupported, pickContacts } from "@/people/infrastructure/phone-contacts";
import {
  keyedWhatsAppUsesShareSheet,
  shareKeyedLinkToWhatsApp,
  type KeyedWhatsAppOutcome,
} from "@/shared/device/share";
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
  savedInviteLink: vi.fn(async () => null),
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

const LINK_KEY = "AAECAwQFBgcICQoLDA0ODw";
const keyedLink = {
  groupId,
  token: "tok123",
  expiresAt: null,
  maxUses: null,
  linkKey: LINK_KEY,
  sealedAt: { groupId, epoch: 1 },
};
/** Made before the short links, so its path carries the whole token. */
const savedLink = {
  token: "tokSaved".repeat(4),
  linkKey: "A".repeat(43),
  expiresAt: "2027-01-05T15:00:00.000Z",
  sealedAt: { groupId, epoch: 1 },
};
const SAVED_URL = `http://localhost:3000/join/${savedLink.token}#${savedLink.linkKey}`;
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

async function linkReady() {
  await waitFor(() => expect(screen.getByRole("button", { name: "Desativar link" })).toBeEnabled());
}

async function changeLink(action: string) {
  await userEvent.click(screen.getByRole("button", { name: action }));
  const question = await screen.findByRole("alertdialog");
  const verb = action === "Novo link" ? "Trocar link" : action;
  await userEvent.click(within(question).getByRole("button", { name: verb }));
  await waitFor(() => expect(question).not.toBeInTheDocument());
}

/** Opens the modal and loads contacts through the picker, as a user would. */
async function renderWithContacts(contacts: { name: string; phone: string }[]) {
  vi.mocked(createInviteLink).mockResolvedValue(keyedLink);
  vi.mocked(isContactPickerSupported).mockReturnValue(true);
  vi.mocked(pickContacts).mockResolvedValue({ status: "ok", contacts });

  render(
    <GroupInviteModal open={true} onClose={vi.fn()} groupId={groupId} groupName={groupName} groupSize="5 pessoas" />,
  );

  await linkReady();
  await userEvent.click(screen.getByRole("button", { name: "Escolher dos contatos" }));
  await screen.findByText(contacts[0].name);
}

describe("GroupInviteModal", () => {
  it("renders nothing when open is false", () => {
    const { container } = render(
      <GroupInviteModal open={false} onClose={vi.fn()} groupId={groupId} groupName={groupName} groupSize="5 pessoas" />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("generates an invite link and draws the QR code on open", async () => {
    const { promise, resolve } = Promise.withResolvers<CreatedInviteLink>();

    vi.mocked(createInviteLink).mockReturnValue(promise);

    render(
      <GroupInviteModal open={true} onClose={vi.fn()} groupId={groupId} groupName={groupName} groupSize="5 pessoas" />,
    );

    expect(screen.getByRole("status", { name: "Gerando QR code" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mandar no WhatsApp" })).toBeDisabled();
    expect(screen.getByText("5 pessoas")).toBeInTheDocument();

    resolve(keyedLink);

    await waitFor(() => {
      expect(createInviteLink).toHaveBeenCalledWith(groupId, expect.any(String), null, expect.any(Function));
      const [, expiresAt] = vi.mocked(createInviteLink).mock.calls[0];
      const days = (Date.parse(expiresAt as string) - Date.now()) / (24 * 60 * 60 * 1000);
      expect(days).toBeCloseTo(7, 2);
      expect(qrShape).toHaveBeenCalledWith(`${window.location.origin}/join/tok123#${LINK_KEY}`);
    });
  });

  it("shows the link already sent instead of making one that would turn it off", async () => {
    const pending = Promise.withResolvers<typeof savedLink>();
    vi.mocked(savedInviteLink).mockReturnValueOnce(pending.promise);
    render(
      <GroupInviteModal open={true} onClose={vi.fn()} groupId={groupId} groupName={groupName} groupSize="5 pessoas" />,
    );

    expect(screen.getByRole("status", { name: "Gerando QR code" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mandar no WhatsApp" })).toBeDisabled();
    expect(screen.queryByText(/^Expira em/)).not.toBeInTheDocument();

    pending.resolve(savedLink);
    await linkReady();
    await waitFor(() => expect(qrShape).toHaveBeenLastCalledWith(SAVED_URL));
    expect(screen.getByText("Expira em 5 de janeiro de 2027")).toBeInTheDocument();
    expect(createInviteLink).not.toHaveBeenCalled();
  });

  it("asks about the sent link again, and never replaces it, after the server could not be reached", async () => {
    vi.mocked(savedInviteLink).mockRejectedValueOnce(new RequestError("network")).mockResolvedValueOnce(savedLink);
    render(
      <GroupInviteModal open={true} onClose={vi.fn()} groupId={groupId} groupName={groupName} groupSize="5 pessoas" />,
    );

    await userEvent.click(await screen.findByRole("button", { name: "Gerar link" }));

    await linkReady();
    await waitFor(() => expect(qrShape).toHaveBeenLastCalledWith(SAVED_URL));
    expect(createInviteLink).not.toHaveBeenCalled();
  });

  it("makes another link when asked for a new one, even with one already sent", async () => {
    vi.mocked(savedInviteLink).mockResolvedValueOnce(savedLink);
    vi.mocked(createInviteLink).mockResolvedValueOnce(keyedLink);
    render(
      <GroupInviteModal open={true} onClose={vi.fn()} groupId={groupId} groupName={groupName} groupSize="5 pessoas" />,
    );
    await linkReady();

    await changeLink("Novo link");

    await waitFor(() => expect(qrShape).toHaveBeenLastCalledWith(`http://localhost:3000/join/tok123#${LINK_KEY}`));
    expect(savedInviteLink).toHaveBeenCalledTimes(1);
  });

  it("shows a QR skeleton until the invite QR is drawn", async () => {
    vi.mocked(createInviteLink).mockResolvedValue(keyedLink);
    vi.mocked(qrShape).mockReturnValueOnce(new Promise<never>(() => {}));

    render(
      <GroupInviteModal open={true} onClose={vi.fn()} groupId={groupId} groupName={groupName} groupSize="5 pessoas" />,
    );

    expect(await screen.findByRole("status", { name: "Gerando QR code" })).toBeInTheDocument();
  });

  it("copies the invite link to the clipboard", async () => {
    vi.mocked(createInviteLink).mockResolvedValue(keyedLink);

    render(
      <GroupInviteModal open={true} onClose={vi.fn()} groupId={groupId} groupName={groupName} groupSize="5 pessoas" />,
    );

    await linkReady();

    await userEvent.click(screen.getByRole("button", { name: "Copiar link" }));

    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(`${window.location.origin}/join/tok123#${LINK_KEY}`);
  });

  it("deactivates the link and allows generating a new one", async () => {
    vi.mocked(createInviteLink).mockResolvedValue(keyedLink);
    vi.mocked(deactivateInviteLink).mockResolvedValue(undefined);

    render(
      <GroupInviteModal open={true} onClose={vi.fn()} groupId={groupId} groupName={groupName} groupSize="5 pessoas" />,
    );

    await linkReady();

    await changeLink("Desativar link");

    expect(await screen.findByText("Este grupo não tem link ativo.")).toBeInTheDocument();
    expect(deactivateInviteLink).toHaveBeenCalledWith(groupId);
    expect(toast.success).toHaveBeenCalledWith("Link desativado");
    expect(createInviteLink).toHaveBeenCalledTimes(1);

    const pending = Promise.withResolvers<CreatedInviteLink>();
    vi.mocked(createInviteLink).mockReturnValueOnce(pending.promise);
    await userEvent.click(screen.getByRole("button", { name: "Gerar link" }));
    expect(screen.getByRole("button", { name: "Gerando link…" })).toBeDisabled();

    pending.resolve(keyedLink);
    await linkReady();
    expect(createInviteLink).toHaveBeenCalledTimes(2);
  });

  it("holds the panel in place while a new link takes over, then shows the new one", async () => {
    vi.mocked(createInviteLink).mockResolvedValueOnce(keyedLink);
    render(
      <GroupInviteModal open={true} onClose={vi.fn()} groupId={groupId} groupName={groupName} groupSize="5 pessoas" />,
    );
    await linkReady();

    const pending = Promise.withResolvers<CreatedInviteLink>();
    vi.mocked(createInviteLink).mockReturnValueOnce(pending.promise);
    await changeLink("Novo link");

    expect(screen.getByRole("button", { name: "Gerando…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Copiar link" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Desativar link" })).toBeDisabled();

    pending.resolve({ ...keyedLink, token: `Zz9yY8xX${"b".repeat(28)}` });
    await waitFor(() => expect(qrShape).toHaveBeenLastCalledWith(`http://localhost:3000/join/Zz9yY8xX#${LINK_KEY}`));
    expect(screen.getByRole("button", { name: "Copiar link" })).toBeEnabled();
  });

  it("keeps the old link and its disable action when the server refuses a replacement", async () => {
    vi.mocked(createInviteLink).mockResolvedValueOnce(keyedLink);
    render(
      <GroupInviteModal open={true} onClose={vi.fn()} groupId={groupId} groupName={groupName} groupSize="5 pessoas" />,
    );
    await linkReady();
    vi.mocked(createInviteLink).mockRejectedValueOnce(new RequestError("invite_rate_limited"));

    await changeLink("Novo link");

    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(screen.getByRole("button", { name: "Copiar link" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Desativar link" })).toBeEnabled();
  });

  function loseAnswer(action: string) {
    if (action === "Desativar link") {
      vi.mocked(deactivateInviteLink).mockRejectedValueOnce(new RequestError("network"));
      return;
    }
    vi.mocked(createInviteLink).mockImplementationOnce(async (_group, _expiry, _uses, onSend) => {
      onSend?.();
      throw new RequestError("network");
    });
  }

  it("keeps the current link when its replacement fails before anything is sent", async () => {
    vi.mocked(createInviteLink).mockResolvedValueOnce(keyedLink);
    render(
      <GroupInviteModal open={true} onClose={vi.fn()} groupId={groupId} groupName={groupName} groupSize="5 pessoas" />,
    );
    await linkReady();
    vi.mocked(createInviteLink).mockRejectedValueOnce(new RequestError("network"));

    await changeLink("Novo link");

    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(screen.getByRole("button", { name: "Copiar link" })).toBeEnabled();
  });

  it("does not claim a first link was not made when the answer was lost", async () => {
    loseAnswer("Novo link");

    render(
      <GroupInviteModal open={true} onClose={vi.fn()} groupId={groupId} groupName={groupName} groupSize="5 pessoas" />,
    );

    expect(await screen.findByText("Não deu para confirmar se o link foi gerado.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Desativar link" })).toBeEnabled();
  });

  it.each(["Novo link", "Desativar link"])("withdraws the old link when %s gets no answer", async (action) => {
    vi.mocked(createInviteLink).mockResolvedValueOnce(keyedLink);
    render(
      <GroupInviteModal open={true} onClose={vi.fn()} groupId={groupId} groupName={groupName} groupSize="5 pessoas" />,
    );
    await linkReady();
    loseAnswer(action);

    await changeLink(action);

    expect(await screen.findByRole("button", { name: "Gerar link" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Copiar link" })).not.toBeInTheDocument();
  });

  it.each(["Novo link", "Desativar link"])(
    "keeps the disable action while %s left the link unconfirmed",
    async (action) => {
      vi.mocked(createInviteLink).mockResolvedValueOnce(keyedLink);
      render(
        <GroupInviteModal
          open={true}
          onClose={vi.fn()}
          groupId={groupId}
          groupName={groupName}
          groupSize="5 pessoas"
        />,
      );
      await linkReady();
      loseAnswer(action);

      await changeLink(action);

      expect(await screen.findByText("Não deu para confirmar se o link ainda vale.")).toBeInTheDocument();
      vi.mocked(deactivateInviteLink).mockResolvedValueOnce(undefined);
      await changeLink("Desativar link");
      expect(await screen.findByText("Este grupo não tem link ativo.")).toBeInTheDocument();
    },
  );

  it("turns the link off on screen while it is being disabled", async () => {
    vi.mocked(createInviteLink).mockResolvedValue(keyedLink);
    vi.mocked(deactivateInviteLink).mockReturnValue(new Promise(() => undefined));
    render(
      <GroupInviteModal open={true} onClose={vi.fn()} groupId={groupId} groupName={groupName} groupSize="5 pessoas" />,
    );
    await linkReady();

    await changeLink("Desativar link");

    expect(screen.getByRole("button", { name: "Copiar link" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Mandar no WhatsApp" })).toBeDisabled();
    expect(screen.getByText("Desativando o link…")).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "QR code do convite" })).not.toBeInTheDocument();
  });

  it("offers a contact the replacement link even after sending the old one", async () => {
    vi.mocked(shareKeyedLinkToWhatsApp).mockResolvedValue("copied");
    await renderWithContacts([{ name: "Bia", phone: "+5511999999999" }]);
    await userEvent.click(screen.getByRole("button", { name: "Enviar" }));
    expect(await screen.findByText("Aberto")).toBeInTheDocument();
    vi.mocked(createInviteLink).mockResolvedValueOnce({ ...keyedLink, token: "tok456" });

    await changeLink("Novo link");

    await waitFor(() => expect(screen.getByRole("button", { name: "Enviar" })).toBeEnabled());
    expect(screen.queryByText("Aberto")).not.toBeInTheDocument();
  });

  it("hides the QR and asks for a new link once the group's key rotated past the seal", async () => {
    vi.mocked(createInviteLink).mockResolvedValue(keyedLink);
    render(
      <GroupInviteModal open={true} onClose={vi.fn()} groupId={groupId} groupName={groupName} groupSize="5 pessoas" />,
    );
    await linkReady();

    useKeyStore.setState({ groupEpochs: { [groupId]: 2 } });

    expect(await screen.findByText("Este link não vale mais.")).toBeInTheDocument();
    expect(screen.queryByText("Desativar link")).not.toBeInTheDocument();
  });

  it("clears the issued link when the signed-in account changes", async () => {
    vi.mocked(createInviteLink).mockResolvedValue(keyedLink);
    render(
      <GroupInviteModal open={true} onClose={vi.fn()} groupId={groupId} groupName={groupName} groupSize="5 pessoas" />,
    );
    await linkReady();

    useAppStore.setState({ me: { ...ME, id: "user-b" } });

    expect(await screen.findByText("Este link não vale mais.")).toBeInTheDocument();
    expect(screen.queryByText("Desativar link")).not.toBeInTheDocument();
  });

  it("shows an error message when link creation fails", async () => {
    vi.mocked(createInviteLink).mockRejectedValueOnce(new Error("network"));

    render(
      <GroupInviteModal open={true} onClose={vi.fn()} groupId={groupId} groupName={groupName} groupSize="5 pessoas" />,
    );

    expect(await screen.findByText("O link não foi gerado.")).toBeInTheDocument();
    expect(toast.error).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Gerar link" })).toBeEnabled();
  });

  it("closes on hardware Back instead of navigating away", async () => {
    const onClose = vi.fn();
    vi.mocked(createInviteLink).mockResolvedValue(keyedLink);

    const { rerender, unmount } = render(
      <GroupInviteModal open={true} onClose={onClose} groupId={groupId} groupName={groupName} groupSize="5 pessoas" />,
    );

    await linkReady();

    // true means the app consumed Back; false would let it navigate.
    expect(runBackHandlers()).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);

    // A closed modal leaves nothing registered.
    rerender(
      <GroupInviteModal open={false} onClose={onClose} groupId={groupId} groupName={groupName} groupSize="5 pessoas" />,
    );
    expect(runBackHandlers()).toBe(false);

    rerender(
      <GroupInviteModal open={true} onClose={onClose} groupId={groupId} groupName={groupName} groupSize="5 pessoas" />,
    );
    expect(runBackHandlers()).toBe(true);

    unmount();
    expect(runBackHandlers()).toBe(false);
  });

  it("sends a keyed link through the platform router, never in a WhatsApp text URL", async () => {
    vi.mocked(createInviteLink).mockResolvedValue(keyedLink);
    vi.mocked(shareKeyedLinkToWhatsApp).mockResolvedValue("copied");
    render(
      <GroupInviteModal open={true} onClose={vi.fn()} groupId={groupId} groupName={groupName} groupSize="5 pessoas" />,
    );
    await linkReady();

    await userEvent.click(screen.getByRole("button", { name: "Mandar no WhatsApp" }));

    expect(shareKeyedLinkToWhatsApp).toHaveBeenCalledWith({
      message: `Entra no grupo "${groupName}" pra gente rachar as contas:`,
      url: `${window.location.origin}/join/tok123#${LINK_KEY}`,
    });
    expect(window.open).not.toHaveBeenCalled();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Mensagem copiada, é só colar no WhatsApp"));
  });

  it("opens a keyed link one contact at a time and marks the contact once its chat opened", async () => {
    vi.mocked(shareKeyedLinkToWhatsApp).mockResolvedValue("copied");
    await renderWithContacts([
      { name: "Ana", phone: "+5511999999999" },
      { name: "Bruno", phone: "+5522888888888" },
    ]);

    await userEvent.click(screen.getAllByRole("button", { name: "Enviar" })[0]);

    expect(shareKeyedLinkToWhatsApp).toHaveBeenCalledWith({
      message: `Entra no grupo "${groupName}" pra gente rachar as contas:`,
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
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Não foi possível abrir o WhatsApp. Tente novamente."),
    );
    expect(screen.queryByText("Aberto")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Enviar" }));
    expect(await screen.findByText("Aberto")).toBeInTheDocument();
  });

  it("clears a pending keyed share when the modal closes and reopens", async () => {
    const hung = Promise.withResolvers<KeyedWhatsAppOutcome>();
    vi.mocked(createInviteLink).mockResolvedValue(keyedLink);
    vi.mocked(shareKeyedLinkToWhatsApp).mockReturnValueOnce(hung.promise).mockResolvedValueOnce("copied");
    const { rerender } = render(
      <GroupInviteModal open={true} onClose={vi.fn()} groupId={groupId} groupName={groupName} groupSize="5 pessoas" />,
    );
    await linkReady();

    await userEvent.click(screen.getByRole("button", { name: "Mandar no WhatsApp" }));
    rerender(
      <GroupInviteModal open={false} onClose={vi.fn()} groupId={groupId} groupName={groupName} groupSize="5 pessoas" />,
    );
    rerender(
      <GroupInviteModal open={true} onClose={vi.fn()} groupId={groupId} groupName={groupName} groupSize="5 pessoas" />,
    );
    await linkReady();

    hung.resolve("clipboard_failed");
    await userEvent.click(screen.getByRole("button", { name: "Mandar no WhatsApp" }));

    expect(shareKeyedLinkToWhatsApp).toHaveBeenCalledTimes(2);
    expect(toast.error).not.toHaveBeenCalled();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Mensagem copiada, é só colar no WhatsApp"));
  });
});
