import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import toast from "react-hot-toast";
import type * as Qr from "@/lib/qr";
import { qrShape } from "@/lib/qr";
import { GuestInviteDialog } from "./guest-invite-dialog";
import { buildClaimUrl } from "@/lib/claim-qr";
import { readClaimTokenEntry, writeClaimToken } from "@/lib/claim-token-cache";
import { useAppStore } from "@/stores/app-store";
import { useKeyStore } from "@/stores/key-store";
import type { Me } from "@/types/ledger";
import { formatBRL } from "@/lib/currency";
import { shareKeyedLinkToWhatsApp, type KeyedWhatsAppOutcome } from "@/lib/platform/share";
import { LedgerError } from "@/lib/sync/errors";
import { createGuestClaimToken, revokeGuestClaimToken, type IssuedGuestClaim } from "@/lib/sync/mutations-group";
import { refreshExpense } from "@/lib/sync/refresh";
import type { GuestParticipant } from "@/types/ledger";

vi.mock("react-hot-toast", () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/lib/sync/mutations-group", () => ({
  createGuestClaimToken: vi.fn(),
  revokeGuestClaimToken: vi.fn(),
}));

vi.mock("@/lib/sync/refresh", () => ({
  refreshExpense: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/qr", async (importOriginal) => ({
  ...(await importOriginal<typeof Qr>()),
  qrShape: vi.fn(() => Promise.resolve({ size: 21, path: "M0 0h7v1H0z" })),
}));

vi.mock("@/lib/platform/share", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  shareKeyedLinkToWhatsApp: vi.fn(),
}));

const FUTURE = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
const LINK_KEY = "K".repeat(43);
const OWNER = "user-a";
const KEYED_ENTRY = { token: "gst1_cachedtoken", linkKey: LINK_KEY, expiresAt: FUTURE, sealedAt: { groupId: "g1", epoch: 1 } };
const ME: Me = {
  id: OWNER,
  handle: "me_user",
  name: "Eu Mesmo",
  avatarUrl: null,
  isBot: false,
  email: "me@example.com",
  onboarded: true,
  notificationPreferences: { expenses: true, settlements: true, nudges: true },
};

const guest: GuestParticipant = {
  id: "guest-1",
  displayName: "Bruno",
  claimedBy: null,
  claimLinkGeneration: 1,
};

function renderDialog(overrides: Partial<GuestParticipant> = {}) {
  const props = {
    open: true,
    onOpenChange: vi.fn(),
    guest: { ...guest, ...overrides },
    shareCents: 6000,
    expenseTitle: "Jantar",
    expenseId: "e1",
    groupId: "g1",
  };
  const view = render(<GuestInviteDialog {...props} />);
  return { ...view, props };
}
function stubClipboard(writeText: () => Promise<void>) {
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
}

beforeEach(() => {
  window.localStorage.clear();
  useAppStore.setState({ me: ME });
  useKeyStore.setState({ status: "ready", groupEpochs: { g1: 1 } });
  vi.clearAllMocks();
  vi.mocked(refreshExpense).mockResolvedValue(undefined);
  vi.mocked(createGuestClaimToken).mockResolvedValue({
    token: "gst1_newtoken",
    linkKey: LINK_KEY,
    expiresAt: FUTURE,
    sealedAt: { groupId: "g1", epoch: 1 },
  });
  vi.mocked(revokeGuestClaimToken).mockResolvedValue(undefined);
  delete (navigator as { share?: unknown }).share;
  delete (navigator as { clipboard?: unknown }).clipboard;
});

describe("GuestInviteDialog", () => {
  it("shows no share button when navigator.share is unavailable", () => {
    writeClaimToken(guest.id, OWNER, { token: "gst1_cachedtoken", linkKey: null, expiresAt: FUTURE, sealedAt: null });
    renderDialog();

    expect(
      screen.queryByRole("button", { name: "Compartilhar" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Copiar link" }),
    ).toBeInTheDocument();
    // The credential-bearing URL is never printed on the surface.
    expect(screen.queryByText(/claim#/)).not.toBeInTheDocument();
  });

  it("copies the exact full claim URL without ever printing it", async () => {
    // userEvent.setup() installs its own clipboard stub, so the real spy has
    // to be installed after it.
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    stubClipboard(writeText);
    writeClaimToken(guest.id, OWNER, { token: "gst1_cachedtoken", linkKey: null, expiresAt: FUTURE, sealedAt: null });
    renderDialog();

    expect(screen.queryByText(/claim#/)).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Copiar link" }));

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(
        "http://localhost:3000/claim#gst1_cachedtoken",
      );
    });
    expect(toast.success).toHaveBeenCalledWith("Link copiado");
  });

  it("expands the claim QR and encodes the exact claim URL", async () => {
    const user = userEvent.setup();
    writeClaimToken(guest.id, OWNER, { token: "gst1_cachedtoken", linkKey: null, expiresAt: FUTURE, sealedAt: null });
    renderDialog();

    expect(screen.getByText("Convidar Bruno")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Mostrar QR code" }));

    expect(await screen.findByRole("img", { name: "QR code do convite de Bruno" })).toBeInTheDocument();
    expect(qrShape).toHaveBeenCalledWith(buildClaimUrl({ token: "gst1_cachedtoken", linkKey: null }));

    // The code opens in place: the invite actions stay on screen instead of
    // a second sheet covering them.
    expect(screen.getByText("Convidar Bruno")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copiar link" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Ocultar QR code" }));

    expect(screen.queryByRole("img", { name: "QR code do convite de Bruno" })).not.toBeInTheDocument();
  });

  it("toasts success after copying and keeps the failure visible when copy is denied", async () => {
    const user = userEvent.setup();
    writeClaimToken(guest.id, OWNER, { token: "gst1_cachedtoken", linkKey: null, expiresAt: FUTURE, sealedAt: null });
    stubClipboard(vi.fn().mockResolvedValue(undefined));
    renderDialog();

    await user.click(screen.getByRole("button", { name: "Copiar link" }));
    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("Link copiado");
    });

    stubClipboard(vi.fn().mockRejectedValue(new Error("denied")));
    await user.click(screen.getByRole("button", { name: "Copiar link" }));
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        "Não foi possível copiar o link",
      );
    });
  });

  it("does not generate a link on open; generation is an explicit action", async () => {
    renderDialog({ claimLinkGeneration: 0 });

    expect(createGuestClaimToken).not.toHaveBeenCalled();

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Gerar link" }));

    await waitFor(() => {
      expect(createGuestClaimToken).toHaveBeenCalledWith({ guestId: "guest-1", groupId: "g1" });
    });
    await waitFor(() => {
      expect(refreshExpense).toHaveBeenCalledWith("e1");
    });
    expect(readClaimTokenEntry(guest.id, OWNER)).toMatchObject({ token: "gst1_newtoken", linkKey: LINK_KEY });
  });

  it("an outside dismiss tap only closes and never revokes the link", async () => {
    writeClaimToken(guest.id, OWNER, { token: "gst1_cachedtoken", linkKey: null, expiresAt: FUTURE, sealedAt: null });
    const user = userEvent.setup();
    const { props } = renderDialog();

    const backdrop = document.querySelector('[data-slot="dialog-overlay"]');
    expect(backdrop).not.toBeNull();
    await user.click(backdrop as HTMLElement);

    expect(props.onOpenChange).toHaveBeenCalled();
    expect(props.onOpenChange.mock.calls[0]?.[0]).toBe(false);
    expect(revokeGuestClaimToken).not.toHaveBeenCalled();
    expect(createGuestClaimToken).not.toHaveBeenCalled();
  });

  it("replaces the link after confirm and keeps replacing while the guest is unclaimed", async () => {
    const user = userEvent.setup();
    writeClaimToken(guest.id, OWNER, { token: "gst1_cachedtoken", linkKey: null, expiresAt: FUTURE, sealedAt: null });
    const { rerender, props } = renderDialog();

    await user.click(screen.getByRole("button", { name: "Substituir link" }));
    expect(screen.getByText("Invalidar link atual?")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Substituir" }));
    await waitFor(() => {
      expect(createGuestClaimToken).toHaveBeenCalledWith({ guestId: "guest-1", groupId: "g1" });
    });
    await waitFor(() => {
      expect(refreshExpense).toHaveBeenCalledWith("e1");
    });

    rerender(
      <GuestInviteDialog {...props} guest={{ ...guest, claimLinkGeneration: 3 }} />,
    );

    expect(screen.getByRole("button", { name: "Substituir link" })).toBeInTheDocument();
  });

  it("hides the replace action once the guest has been claimed", () => {
    writeClaimToken(guest.id, OWNER, { token: "gst1_cachedtoken", linkKey: null, expiresAt: FUTURE, sealedAt: null });
    renderDialog({ claimedBy: "user-9" });

    expect(
      screen.queryByRole("button", { name: "Substituir link" }),
    ).not.toBeInTheDocument();
  });

  it("revokes the link and drops it from this device", async () => {
    const user = userEvent.setup();
    writeClaimToken(guest.id, OWNER, { token: "gst1_cachedtoken", linkKey: null, expiresAt: FUTURE, sealedAt: null });
    renderDialog();

    await user.click(screen.getByRole("button", { name: "Revogar link" }));

    await waitFor(() => {
      expect(revokeGuestClaimToken).toHaveBeenCalledWith("guest-1");
    });
    expect(readClaimTokenEntry(guest.id, OWNER)).toBeNull();
    expect(
      await screen.findByRole("button", { name: "Gerar link" }),
    ).toBeInTheDocument();
  });

  it("shows Revogando… on the revoke action until the link is revoked", async () => {
    const user = userEvent.setup();
    writeClaimToken(guest.id, OWNER, { token: "gst1_cachedtoken", linkKey: null, expiresAt: FUTURE, sealedAt: null });
    vi.mocked(revokeGuestClaimToken).mockReturnValueOnce(new Promise(() => undefined));
    renderDialog();

    await user.click(screen.getByRole("button", { name: "Revogar link" }));

    expect(screen.getByRole("button", { name: "Revogando…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Revogando…" })).toHaveAttribute("aria-busy", "true");
  });

  it("shows Substituindo… on the confirmation until the replacement settles", async () => {
    const user = userEvent.setup();
    writeClaimToken(guest.id, OWNER, { token: "gst1_cachedtoken", linkKey: null, expiresAt: FUTURE, sealedAt: null });
    vi.mocked(createGuestClaimToken).mockReturnValueOnce(new Promise(() => undefined));
    renderDialog();

    await user.click(screen.getByRole("button", { name: "Substituir link" }));
    await user.click(screen.getByRole("button", { name: "Substituir" }));

    expect(screen.getByRole("button", { name: "Substituindo…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Substituindo…" })).toHaveAttribute("aria-busy", "true");
  });

  it("ignores an expired cached token and offers to generate another", () => {
    writeClaimToken(guest.id, OWNER, { token: "gst1_cachedtoken", linkKey: null, expiresAt: new Date(Date.now() - 1000).toISOString(), sealedAt: null });
    renderDialog({ claimLinkGeneration: 1 });

    expect(screen.getByRole("button", { name: "Gerar link" })).toBeInTheDocument();
    expect(screen.queryByText(/gst1_cachedtoken/)).not.toBeInTheDocument();
    expect(createGuestClaimToken).not.toHaveBeenCalled();
  });

  it("toasts the ledger error and keeps the dialog when the replacement fails", async () => {
    const user = userEvent.setup();
    vi.mocked(createGuestClaimToken).mockRejectedValue(new LedgerError("guest_not_found"));
    writeClaimToken(guest.id, OWNER, { token: "gst1_cachedtoken", linkKey: null, expiresAt: FUTURE, sealedAt: null });
    renderDialog();

    await user.click(screen.getByRole("button", { name: "Substituir link" }));
    await user.click(screen.getByRole("button", { name: "Substituir" }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("Não achamos esse convidado.");
    });
    expect(screen.getByRole("button", { name: "Copiar link" })).toBeInTheDocument();
  });

  it("keeps a keyless claim link on the WhatsApp text anchor", () => {
    writeClaimToken(guest.id, OWNER, { token: "gst1_cachedtoken", linkKey: null, expiresAt: FUTURE, sealedAt: null });
    renderDialog();

    const href = screen.getByLabelText("Enviar pelo WhatsApp").getAttribute("href");
    expect(href).toMatch(/^https:\/\/wa\.me\/\?text=/);
    expect(href).toContain(encodeURIComponent("http://localhost:3000/claim#gst1_cachedtoken"));
  });

  it("sends a keyed claim link through the platform router, one tap at a time", async () => {
    const user = userEvent.setup();
    const pending = Promise.withResolvers<KeyedWhatsAppOutcome>();
    vi.mocked(shareKeyedLinkToWhatsApp).mockReturnValueOnce(pending.promise).mockResolvedValue("dismissed");
    writeClaimToken(guest.id, OWNER, KEYED_ENTRY);
    renderDialog();

    expect(document.querySelector('a[href*="wa.me"]')).toBeNull();
    const whatsapp = screen.getByRole("button", { name: "Enviar no WhatsApp" });
    await user.click(whatsapp);
    await user.click(whatsapp);

    expect(shareKeyedLinkToWhatsApp).toHaveBeenCalledTimes(1);
    expect(shareKeyedLinkToWhatsApp).toHaveBeenCalledWith({
      message: `Participe da conta "Jantar" no Dividimos! Sua parte: ${formatBRL(6000)}`,
      url: `http://localhost:3000/claim#gst1_cachedtoken~${LINK_KEY}`,
    });
    pending.resolve("copied");
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Mensagem copiada, é só colar no WhatsApp"));

    await user.click(whatsapp);
    expect(shareKeyedLinkToWhatsApp).toHaveBeenCalledTimes(2);
  });

  it.each<[KeyedWhatsAppOutcome, string]>([
    ["unsupported", "Não foi possível compartilhar. Use “Copiar link”."],
    ["clipboard_failed", "Não foi possível copiar a mensagem. Tente novamente."],
    ["popup_blocked", "Não foi possível abrir o WhatsApp. Tente novamente."],
  ])("tells the host why a keyed share ended %s", async (outcome, message) => {
    const user = userEvent.setup();
    vi.mocked(shareKeyedLinkToWhatsApp).mockResolvedValue(outcome);
    writeClaimToken(guest.id, OWNER, KEYED_ENTRY);
    renderDialog();

    await user.click(screen.getByRole("button", { name: "Enviar no WhatsApp" }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message));
  });
  it("offers no link another account left on this device", () => {
    writeClaimToken(guest.id, "user-b", { token: "gst1_btaken", linkKey: null, expiresAt: FUTURE, sealedAt: null });
    renderDialog();

    expect(screen.getByRole("button", { name: "Gerar link" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Copiar link" })).not.toBeInTheDocument();
  });

  it("keeps a keyed cached link only while its seal names the group's latest epoch", async () => {
    writeClaimToken(guest.id, OWNER, KEYED_ENTRY);
    renderDialog();

    expect(screen.getByRole("button", { name: "Copiar link" })).toBeInTheDocument();

    useKeyStore.setState({ groupEpochs: { g1: 2 } });

    expect(await screen.findByRole("button", { name: "Gerar link" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Copiar link" })).not.toBeInTheDocument();
  });

  it("does not cache or show a late issue result after the account switches", async () => {
    const user = userEvent.setup();
    renderDialog({ claimLinkGeneration: 0 });
    const pending = Promise.withResolvers<IssuedGuestClaim>();
    vi.mocked(createGuestClaimToken).mockReturnValue(pending.promise);

    await user.click(screen.getByRole("button", { name: "Gerar link" }));
    useAppStore.setState({ me: { ...ME, id: "user-b" } });
    pending.resolve({ token: "gst1_late", linkKey: LINK_KEY, expiresAt: FUTURE, sealedAt: { groupId: "g1", epoch: 1 } });

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Gerar link" })).toBeInTheDocument();
    });
    expect(readClaimTokenEntry(guest.id, OWNER)).toBeNull();
    expect(readClaimTokenEntry(guest.id, "user-b")).toBeNull();
  });

});
