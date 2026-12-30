import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import toast from "react-hot-toast";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ShareLinkControls, SharePanel, type ShareLinkState } from "./share-panel";
import type * as QrModule from "@/shared/ui/qr-shape";

vi.mock("@/shared/ui/qr-shape", async (importOriginal) => ({
  ...(await importOriginal<typeof QrModule>()),
  qrShape: vi.fn(() => Promise.resolve({ size: 21, path: "M0 0h7v1H0z" })),
}));

vi.mock("react-hot-toast", () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

const URL_ONE = "https://dividimos.test/join/one";
const URL_TWO = "https://dividimos.test/join/two";

function setNavigator(name: "share" | "clipboard", value: unknown) {
  Object.defineProperty(navigator, name, { configurable: true, value });
}

function panel(link: ShareLinkState, onWhatsApp = vi.fn()) {
  return (
    <SharePanel
      link={link}
      codeLabel="QR code do convite"
      face={<span />}
      name="Viagem pra Paraty"
      detail="5 pessoas"
      message="Entre no grupo!"
      onWhatsApp={onWhatsApp}
    />
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  setNavigator("share", undefined);
});

describe("SharePanel with a link", () => {
  it("draws the code with whose it is", async () => {
    render(panel({ status: "ready", url: URL_ONE }));

    expect(await screen.findByRole("img", { name: "QR code do convite" })).toBeInTheDocument();
    expect(screen.getByText("Viagem pra Paraty")).toBeInTheDocument();
    expect(screen.getByText("5 pessoas")).toBeInTheDocument();
  });

  it("copies the link alone and says so until the link changes", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    setNavigator("clipboard", { writeText });
    const { rerender } = render(panel({ status: "ready", url: URL_ONE }));

    await user.click(screen.getByRole("button", { name: "Copiar link" }));

    expect(await screen.findByRole("button", { name: "Link copiado" })).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledExactlyOnceWith("https://dividimos.test/join/one");
    expect(toast.success).toHaveBeenCalledWith("Link copiado");

    rerender(panel({ status: "ready", url: URL_TWO }));
    expect(screen.getByRole("button", { name: "Copiar link" })).toBeInTheDocument();
  });

  it("says when the link could not be copied", async () => {
    const user = userEvent.setup();
    setNavigator("clipboard", { writeText: vi.fn().mockRejectedValue(new Error("denied")) });
    render(panel({ status: "ready", url: URL_ONE }));

    await user.click(screen.getByRole("button", { name: "Copiar link" }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Não deu pra copiar o link. Tente de novo."));
    expect(screen.getByRole("button", { name: "Copiar link" })).toBeInTheDocument();
  });

  it("offers other apps only where the phone can share", async () => {
    const user = userEvent.setup();
    const { unmount } = render(panel({ status: "ready", url: URL_ONE }));
    expect(screen.queryByRole("button", { name: "Compartilhar" })).not.toBeInTheDocument();
    unmount();

    const share = vi.fn().mockResolvedValue(undefined);
    setNavigator("share", share);
    render(panel({ status: "ready", url: URL_ONE }));
    await user.click(screen.getByRole("button", { name: "Compartilhar" }));

    expect(share).toHaveBeenCalledExactlyOnceWith({
      title: "Dividimos",
      text: "Entre no grupo!",
      url: "https://dividimos.test/join/one",
    });
  });

  it("reports a share that failed and stays quiet when the person closes the share sheet", async () => {
    const user = userEvent.setup();
    const share = vi
      .fn()
      .mockRejectedValueOnce(new DOMException("cancelled", "AbortError"))
      .mockRejectedValueOnce(new Error("failed"));
    setNavigator("share", share);
    render(panel({ status: "ready", url: URL_ONE }));
    const button = screen.getByRole("button", { name: "Compartilhar" });

    await user.click(button);
    expect(share).toHaveBeenCalledTimes(1);
    expect(toast.error).not.toHaveBeenCalled();

    await user.click(button);
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledExactlyOnceWith("Não deu pra compartilhar. Tente copiar o link."),
    );
  });

  it("hands the message and the link to WhatsApp", async () => {
    const user = userEvent.setup();
    const onWhatsApp = vi.fn();
    render(panel({ status: "ready", url: URL_ONE }, onWhatsApp));

    await user.click(screen.getByRole("button", { name: "Mandar no WhatsApp" }));

    expect(onWhatsApp).toHaveBeenCalledExactlyOnceWith({
      message: "Entre no grupo!",
      url: "https://dividimos.test/join/one",
    });
  });
});

describe("SharePanel without a link to send", () => {
  it.each<[string, ShareLinkState]>([
    ["the first link is on its way", { status: "loading" }],
    ["a new link is taking over", { status: "ready", url: URL_ONE, replacing: true }],
  ])("keeps the buttons in place but locked while %s", (_, link) => {
    setNavigator("share", vi.fn());
    render(panel(link));

    expect(screen.getByRole("status", { name: "Gerando QR code" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copiar link" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Compartilhar" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Mandar no WhatsApp" })).toBeDisabled();
  });

  it("says why there is no link and makes one only when asked", async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn();
    const { rerender } = render(
      panel({ status: "missing", note: "Este grupo não tem link ativo.", creating: false, onCreate }),
    );

    expect(screen.getByText("Este grupo não tem link ativo.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Copiar link" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Gerar link" }));
    expect(onCreate).toHaveBeenCalledOnce();

    rerender(panel({ status: "missing", note: "Este grupo não tem link ativo.", creating: true, onCreate }));
    expect(screen.getByRole("button", { name: "Gerando link…" })).toBeDisabled();
    expect(screen.getByRole("status", { name: "Gerando QR code" })).toBeInTheDocument();
  });

  it("offers no button when nobody can make a link", () => {
    render(panel({ status: "missing", note: "Duda já entrou na conta.", creating: false }));

    expect(screen.getByText("Duda já entrou na conta.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Gerar link" })).not.toBeInTheDocument();
  });
});

describe("ShareLinkControls", () => {
  it.each([
    ["Novo link", "Trocar o link?", "Trocar link"],
    ["Desativar link", "Desativar o link?", "Desativar link"],
  ])("asks before %s, because the link people have stops working", async (action, title, verb) => {
    const user = userEvent.setup();
    const onReplace = vi.fn();
    const onDisable = vi.fn();
    const changed = action === "Novo link" ? onReplace : onDisable;
    render(<ShareLinkControls onReplace={onReplace} onDisable={onDisable} />);

    await user.click(screen.getByRole("button", { name: action }));
    await user.click(
      within(await screen.findByRole("alertdialog", { name: title })).getByRole("button", { name: "Cancelar" }),
    );
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(changed).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: action }));
    await user.click(
      within(await screen.findByRole("alertdialog", { name: title })).getByRole("button", { name: verb }),
    );
    await waitFor(() => expect(changed).toHaveBeenCalledOnce());
  });

  it("locks both changes while either one runs", () => {
    const { rerender } = render(<ShareLinkControls onReplace={vi.fn()} replacing onDisable={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Gerando…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Desativar link" })).toBeDisabled();

    rerender(<ShareLinkControls onReplace={vi.fn()} onDisable={vi.fn()} disabling />);
    expect(screen.getByRole("button", { name: "Novo link" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Desativando…" })).toBeDisabled();
  });
});
