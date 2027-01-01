import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import toast from "react-hot-toast";
import { qrShape } from "@/shared/ui/qr-shape";
import { GuestInviteDialog } from "./guest-invite-dialog";
import { buildClaimUrl } from "@/groups/domain/claim-link";
import { readClaimTokenEntry, writeClaimToken } from "@/keys/infrastructure/claim-link-storage";
import { useAppStore } from "@/store/app-store";
import { useKeyStore } from "@/keys/application/keys-store";
import type { Me } from "@/people/domain/person";
import { formatBRL } from "@/shared/kernel/cents";
import { shareKeyedLinkToWhatsApp, type KeyedWhatsAppOutcome } from "@/shared/device/share";
import { RequestError } from "@/shared/kernel/request-error";
import {
  type IssuedGuestClaim,
  createGuestClaimToken,
  renewGuestClaimToken,
  revokeGuestClaimToken,
} from "@/groups/application/claim-guest";
import { loadExpense } from "@/expenses/application/load-expenses";
import type { ExpenseDetail, GuestParticipant } from "@/ledger/domain/expense-record";
import { namedMember, snapshot, signedInUser } from "@/test/store-fixtures";

async function disableLink(user: UserEvent) {
  await user.click(screen.getByRole("button", { name: "Desativar link" }));
  const question = await screen.findByRole("alertdialog", { name: "Desativar o link?" });
  await user.click(within(question).getByRole("button", { name: "Desativar link" }));
}

vi.mock("react-hot-toast");

vi.mock("@/groups/application/claim-guest", () => ({
  createGuestClaimToken: vi.fn(),
  renewGuestClaimToken: vi.fn(() => new Promise(() => undefined)),
  revokeGuestClaimToken: vi.fn(),
}));

vi.mock("@/expenses/application/load-expenses", () => ({
  loadExpense: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/shared/ui/qr-shape", { spy: true });

vi.mock("@/shared/device/share", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  shareKeyedLinkToWhatsApp: vi.fn(),
}));

const FUTURE = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
const LINK_KEY = "K".repeat(43);
const OWNER = "user-a";
const SECRET = "AAECAwQFBgcICQoLDA0ODw";
/** Made before the short links, so its fragment carries the token too. */
const KEYED_ENTRY = {
  token: "gst1_cachedtoken",
  linkKey: LINK_KEY,
  expiresAt: FUTURE,
  sealedAt: { groupId: "g1", epoch: 1 },
  versionNo: 1,
  generation: 1,
};
const ISSUED = {
  token: "gst2_newtoken",
  linkKey: SECRET,
  expiresAt: FUTURE,
  sealedAt: { groupId: "g1", epoch: 1 },
  versionNo: 1,
};

/** The bill as read again after a link was issued, with the server's generation for it. */
function readBill(claimLinkGeneration: number) {
  vi.mocked(loadExpense).mockImplementation(async () => {
    useAppStore.setState({
      expenseDetails: {
        e1: { participants: [{ guest: { ...guest, claimLinkGeneration } }] } as unknown as ExpenseDetail,
      },
    });
  });
}
const ME: Me = signedInUser({
  id: OWNER,
  handle: "me_user",
  name: "Eu Mesmo",
  email: "me@example.com",
  notificationPreferences: { expenses: true, settlements: true, nudges: true },
});

const guest: GuestParticipant = {
  id: "guest-1",
  displayName: "Bruno",
  claimLinkGeneration: 1,
};

function renderDialog(overrides: Partial<GuestParticipant> = {}, expenseId = "e1") {
  const props = {
    open: true,
    onOpenChange: vi.fn(),
    guest: { ...guest, ...overrides },
    shareCents: 6000,
    expenseTitle: "Jantar",
    expenseId,
    groupId: "g1",
  };
  const view = render(<GuestInviteDialog {...props} />);
  return { ...view, props };
}
function renderAskedDialog(overrides: Partial<GuestParticipant> = {}) {
  render(
    <GuestInviteDialog
      open
      onOpenChange={vi.fn()}
      guest={{ ...guest, claimLinkGeneration: 0, ...overrides }}
      shareCents={6000}
      expenseTitle="Jantar"
      expenseId="e1"
      groupId="g1"
      phone="5511988887777"
      issueOnOpen
    />,
  );
}

function stubClipboard(writeText: () => Promise<void>) {
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
}

beforeEach(() => {
  useAppStore.setState({ me: ME, groups: {} });
  useKeyStore.setState({ status: "ready", groupEpochs: { g1: 1 } });
  vi.mocked(loadExpense).mockResolvedValue(undefined);
  vi.mocked(createGuestClaimToken).mockResolvedValue(ISSUED);
  vi.mocked(revokeGuestClaimToken).mockResolvedValue(undefined);
  delete (navigator as { share?: unknown }).share;
  delete (navigator as { clipboard?: unknown }).clipboard;
});

describe("GuestInviteDialog opened by a button that asks for the link", () => {
  it("makes the first link by itself and sends it to the number from the contacts", async () => {
    vi.mocked(shareKeyedLinkToWhatsApp).mockResolvedValue("opened" as KeyedWhatsAppOutcome);
    renderAskedDialog();

    await userEvent.setup().click(await screen.findByRole("button", { name: "Mandar no WhatsApp" }));

    expect(createGuestClaimToken).toHaveBeenCalledTimes(1);
    expect(shareKeyedLinkToWhatsApp).toHaveBeenCalledWith(expect.objectContaining({ phone: "5511988887777" }));
  });

  it("never replaces a link that may already be with somebody", async () => {
    renderAskedDialog({ claimLinkGeneration: 2 });
    await screen.findByRole("dialog", { name: "Convidar Bruno" });
    expect(createGuestClaimToken).not.toHaveBeenCalled();
  });
});

describe("GuestInviteDialog", () => {
  it("shows no share button when navigator.share is unavailable", () => {
    writeClaimToken(guest.id, OWNER, KEYED_ENTRY);
    renderDialog();

    expect(screen.queryByRole("button", { name: "Compartilhar" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copiar link" })).toBeInTheDocument();
    // The credential-bearing URL is never printed on the surface.
    expect(screen.queryByText(/claim#/)).not.toBeInTheDocument();
  });

  it("copies the exact full claim URL without ever printing it", async () => {
    // userEvent.setup() installs its own clipboard stub, so the real spy has
    // to be installed after it.
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    stubClipboard(writeText);
    writeClaimToken(guest.id, OWNER, KEYED_ENTRY);
    renderDialog();

    expect(screen.queryByText(/claim#/)).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Copiar link" }));

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(`http://localhost:3000/claim#gst1_cachedtoken~${LINK_KEY}`);
    });
    expect(toast.success).toHaveBeenCalledWith("Link copiado");
  });

  it("shows the claim QR with the exact claim URL, the guest and their part", async () => {
    writeClaimToken(guest.id, OWNER, KEYED_ENTRY);
    renderDialog();

    const dialog = screen.getByRole("dialog", { name: "Convidar Bruno" });
    expect(dialog).toHaveTextContent(/Parte de R\$\s*60,00/);
    expect(await screen.findByRole("img", { name: "QR code do convite de Bruno" })).toBeInTheDocument();
    expect(qrShape).toHaveBeenCalledWith(buildClaimUrl(KEYED_ENTRY));
  });

  it("toasts success after copying and keeps the failure visible when copy is denied", async () => {
    const user = userEvent.setup();
    writeClaimToken(guest.id, OWNER, KEYED_ENTRY);
    stubClipboard(vi.fn().mockResolvedValue(undefined));
    renderDialog();

    await user.click(screen.getByRole("button", { name: "Copiar link" }));
    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("Link copiado");
    });

    stubClipboard(vi.fn().mockRejectedValue(new Error("denied")));
    await user.click(screen.getByRole("button", { name: "Link copiado" }));
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("Não deu pra copiar o link. Tente de novo.");
    });
  });

  it("does not generate a link on open; generation is an explicit action", async () => {
    renderDialog({ claimLinkGeneration: 0 });

    expect(createGuestClaimToken).not.toHaveBeenCalled();

    const user = userEvent.setup();
    readBill(1);
    await user.click(screen.getByRole("button", { name: "Gerar link" }));

    await waitFor(() => {
      expect(createGuestClaimToken).toHaveBeenCalledWith({
        guestId: "guest-1",
        groupId: "g1",
        onSend: expect.any(Function),
      });
    });
    await waitFor(() => {
      expect(loadExpense).toHaveBeenCalledWith("e1");
    });
    expect(readClaimTokenEntry(guest.id, OWNER)).toMatchObject({ token: "gst2_newtoken", linkKey: SECRET });
  });

  it("an outside dismiss tap only closes and never revokes the link", async () => {
    writeClaimToken(guest.id, OWNER, KEYED_ENTRY);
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
    writeClaimToken(guest.id, OWNER, KEYED_ENTRY);
    const { rerender, props } = renderDialog();

    await user.click(screen.getByRole("button", { name: "Novo link" }));
    expect(screen.getByText("O link atual para de funcionar.")).toBeInTheDocument();
    expect(createGuestClaimToken).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Trocar link" }));
    await waitFor(() => {
      expect(createGuestClaimToken).toHaveBeenCalledWith({
        guestId: "guest-1",
        groupId: "g1",
        onSend: expect.any(Function),
      });
    });
    await waitFor(() => {
      expect(loadExpense).toHaveBeenCalledWith("e1");
    });

    rerender(<GuestInviteDialog {...props} guest={{ ...guest, claimLinkGeneration: 1 }} />);

    expect(screen.getByRole("button", { name: "Novo link" })).toBeInTheDocument();
    await waitFor(() => expect(qrShape).toHaveBeenLastCalledWith(`http://localhost:3000/claim#${SECRET}`));
  });

  it("does not offer a saved link once someone else replaced it", () => {
    writeClaimToken(guest.id, OWNER, KEYED_ENTRY);
    const { rerender, props } = renderDialog();

    rerender(<GuestInviteDialog {...props} guest={{ ...guest, claimLinkGeneration: 2 }} />);

    expect(screen.getByRole("button", { name: "Gerar link" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Copiar link" })).not.toBeInTheDocument();
  });

  it("says the guest is in, with no link to send, once the guest has been claimed", () => {
    writeClaimToken(guest.id, OWNER, KEYED_ENTRY);
    const rute = namedMember("user-9", "accepted", "Rute Sales");
    useAppStore.setState({
      groups: {
        g1: snapshot("g1", {
          members: [rute],
          formerGuests: [{ id: guest.id, displayName: "Bruno", claimedBy: rute.userId }],
        }),
      },
    });
    renderDialog();

    expect(screen.getByText("Bruno já entrou no grupo.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Novo link" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Gerar link" })).not.toBeInTheDocument();
  });

  it("revokes the link and drops it from this device", async () => {
    const user = userEvent.setup();
    writeClaimToken(guest.id, OWNER, KEYED_ENTRY);
    renderDialog();

    await disableLink(user);

    await waitFor(() => {
      expect(revokeGuestClaimToken).toHaveBeenCalledWith("guest-1");
    });
    expect(readClaimTokenEntry(guest.id, OWNER)).toBeNull();
    expect(await screen.findByRole("button", { name: "Gerar link" })).toBeInTheDocument();
  });

  it("shows Desativando… on the disable action until the link is off", async () => {
    const user = userEvent.setup();
    writeClaimToken(guest.id, OWNER, KEYED_ENTRY);
    vi.mocked(revokeGuestClaimToken).mockReturnValueOnce(new Promise(() => undefined));
    renderDialog();

    await disableLink(user);

    expect(screen.getByRole("button", { name: "Desativando…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Desativando…" })).toHaveAttribute("aria-busy", "true");
  });

  it("shows Gerando… and holds the link back until the replacement settles", async () => {
    const user = userEvent.setup();
    writeClaimToken(guest.id, OWNER, KEYED_ENTRY);
    vi.mocked(createGuestClaimToken).mockReturnValueOnce(new Promise(() => undefined));
    renderDialog();

    await user.click(screen.getByRole("button", { name: "Novo link" }));
    await user.click(screen.getByRole("button", { name: "Trocar link" }));

    expect(screen.getByRole("button", { name: "Gerando…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Gerando…" })).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("button", { name: "Copiar link" })).toBeDisabled();
  });

  it("ignores an expired cached token and offers to generate another", () => {
    writeClaimToken(guest.id, OWNER, { ...KEYED_ENTRY, expiresAt: new Date(Date.now() - 1000).toISOString() });
    renderDialog({ claimLinkGeneration: 1 });

    expect(screen.getByRole("button", { name: "Gerar link" })).toBeInTheDocument();
    expect(screen.queryByText(/gst1_cachedtoken/)).not.toBeInTheDocument();
    expect(createGuestClaimToken).not.toHaveBeenCalled();
  });

  it("toasts the ledger error and keeps the dialog when the replacement fails", async () => {
    const user = userEvent.setup();
    vi.mocked(createGuestClaimToken).mockRejectedValue(new RequestError("guest_not_found"));
    writeClaimToken(guest.id, OWNER, KEYED_ENTRY);
    renderDialog();

    await user.click(screen.getByRole("button", { name: "Novo link" }));
    await user.click(screen.getByRole("button", { name: "Trocar link" }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("Não achamos esse convidado.");
    });
    expect(screen.getByRole("button", { name: "Copiar link" })).toBeEnabled();
  });

  it("keeps the link as it was when replacing it fails before anything is sent", async () => {
    const user = userEvent.setup();
    vi.mocked(createGuestClaimToken).mockRejectedValue(new RequestError("network"));
    writeClaimToken(guest.id, OWNER, KEYED_ENTRY);
    renderDialog();

    await user.click(screen.getByRole("button", { name: "Novo link" }));
    await user.click(screen.getByRole("button", { name: "Trocar link" }));

    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(screen.getByRole("button", { name: "Copiar link" })).toBeEnabled();
    expect(readClaimTokenEntry(guest.id, OWNER)?.token).toBe("gst1_cachedtoken");
  });

  it.each(["Novo link", "Desativar link"])(
    "holds the saved link, unconfirmed and disableable, when %s gets no answer",
    async (action) => {
      const user = userEvent.setup();
      vi.mocked(createGuestClaimToken).mockImplementation(async (input) => {
        input.onSend?.();
        throw new RequestError("network");
      });
      vi.mocked(revokeGuestClaimToken).mockRejectedValue(new RequestError("network"));
      vi.mocked(loadExpense).mockRejectedValue(new RequestError("network"));
      writeClaimToken(guest.id, OWNER, KEYED_ENTRY);
      const { unmount } = renderDialog();

      if (action === "Desativar link") await disableLink(user);
      if (action === "Novo link") {
        await user.click(screen.getByRole("button", { name: action }));
        await user.click(screen.getByRole("button", { name: "Trocar link" }));
      }

      expect(await screen.findByText("Não deu para confirmar se o link ainda vale.")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Copiar link" })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Desativar link" })).toBeEnabled();
      expect(readClaimTokenEntry(guest.id, OWNER)?.token).toBe("gst1_cachedtoken");

      unmount();
      renderDialog();
      expect(screen.queryByRole("button", { name: "Copiar link" })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Desativar link" })).toBeEnabled();
    },
  );

  it("keeps Desativar link while a first link got no answer", async () => {
    const user = userEvent.setup();
    vi.mocked(createGuestClaimToken).mockImplementation(async (input) => {
      input.onSend?.();
      throw new RequestError("network");
    });
    vi.mocked(loadExpense).mockRejectedValue(new RequestError("network"));
    renderDialog({ claimLinkGeneration: 0 });
    await user.click(screen.getByRole("button", { name: "Gerar link" }));

    expect(await screen.findByRole("button", { name: "Desativar link" })).toBeEnabled();
    expect(screen.getByText("Não deu para confirmar se o link ainda vale.")).toBeInTheDocument();
  });

  it("does not send the person to another phone when the replacement that got no answer had landed", async () => {
    const user = userEvent.setup();
    vi.mocked(createGuestClaimToken).mockImplementation(async (input) => {
      input.onSend?.();
      throw new RequestError("network");
    });
    readBill(2);
    writeClaimToken(guest.id, OWNER, KEYED_ENTRY);
    const { rerender, props } = renderDialog({ claimLinkGeneration: 1 });

    await user.click(screen.getByRole("button", { name: "Novo link" }));
    await user.click(screen.getByRole("button", { name: "Trocar link" }));
    await waitFor(() => expect(loadExpense).toHaveBeenCalledWith("e1"));
    rerender(<GuestInviteDialog {...props} guest={{ ...guest, claimLinkGeneration: 2 }} />);

    expect(screen.getByText("Não deu para confirmar se o link ainda vale.")).toBeInTheDocument();
    expect(screen.queryByText(/ficou no aparelho/)).not.toBeInTheDocument();
  });

  it("shows the saved link again once the reloaded bill still vouches for it", async () => {
    const user = userEvent.setup();
    vi.mocked(revokeGuestClaimToken).mockRejectedValue(new RequestError("network"));
    readBill(1);
    writeClaimToken(guest.id, OWNER, KEYED_ENTRY);
    renderDialog({ claimLinkGeneration: 1 });

    await disableLink(user);

    await waitFor(() => expect(loadExpense).toHaveBeenCalledWith("e1"));
    expect(await screen.findByRole("button", { name: "Copiar link" })).toBeEnabled();
  });

  it.each([
    { generation: 1, shown: 1 },
    { generation: 2, shown: 0 },
  ])("shows a link saved before the update only while nothing can have replaced it (%o)", ({ generation, shown }) => {
    const { token, linkKey, expiresAt, sealedAt } = KEYED_ENTRY;
    window.localStorage.setItem(
      `dividimos:claim-token:${guest.id}`,
      JSON.stringify({ ownerId: OWNER, token, linkKey, expiresAt, sealedAt }),
    );
    renderDialog({ claimLinkGeneration: generation });

    expect(
      screen.queryAllByRole("button", { name: "Copiar link" }).filter((button) => !button.hasAttribute("disabled")),
    ).toHaveLength(shown);
    expect(readClaimTokenEntry(guest.id, OWNER)?.token).toBe("gst1_cachedtoken");
  });

  it("sends a keyed claim link through the platform router, one tap at a time", async () => {
    const user = userEvent.setup();
    const pending = Promise.withResolvers<KeyedWhatsAppOutcome>();
    vi.mocked(shareKeyedLinkToWhatsApp).mockReturnValueOnce(pending.promise).mockResolvedValue("dismissed");
    writeClaimToken(guest.id, OWNER, KEYED_ENTRY);
    renderDialog();

    expect(document.querySelector('a[href*="wa.me"]')).toBeNull();
    const whatsapp = screen.getByRole("button", { name: "Mandar no WhatsApp" });
    await user.click(whatsapp);
    await user.click(whatsapp);

    expect(shareKeyedLinkToWhatsApp).toHaveBeenCalledTimes(1);
    expect(shareKeyedLinkToWhatsApp).toHaveBeenCalledWith({
      message: `Sua parte em "Jantar" deu ${formatBRL(6000)}. Confirma aqui:`,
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

    await user.click(screen.getByRole("button", { name: "Mandar no WhatsApp" }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message));
  });

  it.each([
    {
      netCents: -32_000,
      detail: /Falta acertar R\$\s320,00/,
      message: `Sua parte em "Praia" está em ${formatBRL(32_000)}. Confirma aqui:`,
    },
    { netCents: 0, detail: /Tudo acertado/, message: 'Você está em 14 contas de "Praia". Confirma aqui:' },
  ])("speaks for all the bills once the guest is on several ($netCents)", async ({ netCents, detail, message }) => {
    const user = userEvent.setup();
    const group = snapshot("g1");
    useAppStore.setState({
      groups: {
        g1: {
          ...group,
          group: { ...group.group, name: "Praia" },
          guests: [{ id: guest.id, displayName: "Bruno", expenseId: "e1", billCount: 14 }],
          balances: netCents === 0 ? [] : [{ kind: "guest", participantId: guest.id, netCents }],
        },
      },
    });
    vi.mocked(shareKeyedLinkToWhatsApp).mockResolvedValue("dismissed");
    writeClaimToken(guest.id, OWNER, KEYED_ENTRY);
    renderDialog();

    expect(screen.getByRole("dialog", { name: "Convidar Bruno" })).toHaveTextContent(detail);
    await user.click(screen.getByRole("button", { name: "Mandar no WhatsApp" }));
    expect(shareKeyedLinkToWhatsApp).toHaveBeenCalledWith(expect.objectContaining({ message }));
  });

  it("does not ask for money that was given back to the guest", async () => {
    const user = userEvent.setup();
    const refundBill = "11111111-1111-8111-8111-111111111111";
    const group = snapshot("g1");
    useAppStore.setState({
      groups: {
        g1: {
          ...group,
          group: { ...group.group, name: "Praia" },
          guests: [{ id: guest.id, displayName: "Bruno", expenseId: refundBill, billCount: 1 }],
          balances: [],
        },
      },
    });
    vi.mocked(shareKeyedLinkToWhatsApp).mockResolvedValue("dismissed");
    writeClaimToken(guest.id, OWNER, KEYED_ENTRY);
    renderDialog({}, refundBill);

    expect(screen.getByRole("dialog", { name: "Convidar Bruno" })).toHaveTextContent("Tudo acertado");
    await user.click(screen.getByRole("button", { name: "Mandar no WhatsApp" }));
    expect(shareKeyedLinkToWhatsApp).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Você está em 1 conta de "Praia". Confirma aqui:' }),
    );
  });

  it("renews a saved link when its invite opens, and the link stays the same", async () => {
    vi.mocked(renewGuestClaimToken).mockResolvedValueOnce("2027-02-28T15:00:00.000Z");
    writeClaimToken(guest.id, OWNER, KEYED_ENTRY);
    renderDialog();

    expect(screen.getByRole("button", { name: "Copiar link" })).toBeEnabled();
    expect(await screen.findByText(/Expira em 28 de fevereiro de 2027/)).toBeInTheDocument();
    expect(renewGuestClaimToken).toHaveBeenCalledExactlyOnceWith({
      guestId: guest.id,
      groupId: "g1",
      link: expect.objectContaining({ token: KEYED_ENTRY.token, versionNo: 1 }),
    });
    expect(readClaimTokenEntry(guest.id, OWNER)).toMatchObject({
      ...KEYED_ENTRY,
      expiresAt: "2027-02-28T15:00:00.000Z",
    });
  });

  it("drops a saved link the server does not take any more", async () => {
    vi.mocked(renewGuestClaimToken).mockRejectedValueOnce(new RequestError("invalid_token"));
    writeClaimToken(guest.id, OWNER, KEYED_ENTRY);
    renderDialog();

    expect(await screen.findByRole("button", { name: "Gerar link" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Copiar link" })).not.toBeInTheDocument();
    expect(readClaimTokenEntry(guest.id, OWNER)).toBeNull();
  });

  it("keeps showing a link that could not be renewed for lack of connection", async () => {
    const renewal = Promise.withResolvers<string>();
    vi.mocked(renewGuestClaimToken).mockReturnValueOnce(renewal.promise);
    writeClaimToken(guest.id, OWNER, KEYED_ENTRY);
    renderDialog();
    await act(async () => renewal.reject(new RequestError("network")));

    expect(screen.getByRole("button", { name: "Copiar link" })).toBeEnabled();
    expect(readClaimTokenEntry(guest.id, OWNER)?.token).toBe(KEYED_ENTRY.token);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("keeps a new link when the answer about the one it replaced comes late", async () => {
    const user = userEvent.setup();
    const renewal = Promise.withResolvers<string>();
    vi.mocked(renewGuestClaimToken).mockReturnValueOnce(renewal.promise);
    readBill(2);
    writeClaimToken(guest.id, OWNER, KEYED_ENTRY);
    renderDialog();
    await user.click(screen.getByRole("button", { name: "Novo link" }));
    await user.click(screen.getByRole("button", { name: "Trocar link" }));
    await waitFor(() => expect(readClaimTokenEntry(guest.id, OWNER)?.token).toBe("gst2_newtoken"));

    await act(async () => renewal.reject(new RequestError("invalid_token")));

    expect(readClaimTokenEntry(guest.id, OWNER)?.token).toBe("gst2_newtoken");
  });

  it("offers no link another account left on this device", () => {
    writeClaimToken(guest.id, "user-b", { ...KEYED_ENTRY, token: "gst1_btaken" });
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
    pending.resolve({ ...ISSUED, token: "gst2_late" });

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Gerar link" })).toBeInTheDocument();
    });
    expect(readClaimTokenEntry(guest.id, OWNER)).toBeNull();
    expect(readClaimTokenEntry(guest.id, "user-b")).toBeNull();
  });
});
