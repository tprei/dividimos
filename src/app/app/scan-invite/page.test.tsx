import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import toast from "react-hot-toast";

const { decodeHolder, mocks } = vi.hoisted(() => ({
  decodeHolder: { payload: "" },
  mocks: {
    push: vi.fn(),
    joinByLink: vi.fn(),
    findPersonByHandle: vi.fn(),
    startDirectMessage: vi.fn(),
  },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push }),
}));

vi.mock("@/expenses/ui/receipt/qr-scanner-view", () => ({
  QrScannerView: ({
    onDecode,
    paused,
    collapsed,
    onExpand,
  }: {
    onDecode: (data: string) => void;
    paused?: boolean;
    collapsed?: boolean;
    onExpand?: () => void;
  }) => (
    <div data-testid="scanner" data-collapsed={String(Boolean(collapsed))} data-paused={String(Boolean(paused))}>
      <button type="button" aria-label="decodificar" onClick={() => onDecode(decodeHolder.payload)} />
      {collapsed && (
        <button type="button" onClick={onExpand}>
          Mostrar câmera
        </button>
      )}
    </div>
  ),
}));

vi.mock("react-hot-toast", () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/groups/application/find-person", () => ({
  findPersonByHandle: mocks.findPersonByHandle,
}));
vi.mock("@/groups/application/start-direct-message", () => ({
  startDirectMessage: mocks.startDirectMessage,
}));
vi.mock("@/groups/application/join-by-link", () => ({
  joinByLink: mocks.joinByLink,
}));

import ScanInvitePage from "./page";
import { RequestError } from "@/shared/kernel/request-error";

const PROD = "https://www.dividimos.ai";
const TOKEN = "a".repeat(32);
const LINK_KEY = "B".repeat(43);
const ROOM_ID = "00000000-0000-4000-8000-000000000001";
const ROOM_TOKEN = `armj1_${"A".repeat(43)}~${"A".repeat(43)}`;

async function decode(payload: string) {
  decodeHolder.payload = payload;
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "decodificar" }));
}

function setDevices(kinds: MediaDeviceKind[]) {
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { enumerateDevices: () => Promise.resolve(kinds.map((kind) => ({ kind }))) },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  decodeHolder.payload = "";
  setDevices(["videoinput"]);
});

describe("ScanInvitePage router", () => {
  it("opens a pasted invitation without a camera and rejects unrelated text", async () => {
    const user = userEvent.setup();
    mocks.joinByLink.mockResolvedValueOnce({ groupId: "g-manual", ledgerVersion: 1, eventId: 1 });
    render(<ScanInvitePage />);
    const field = screen.getByLabelText("Link ou código");
    await user.type(field, "texto qualquer");
    await user.click(screen.getByRole("button", { name: "Abrir convite" }));
    expect(screen.getByRole("status")).toHaveTextContent("Esse código não é um convite do Dividimos.");
    expect(mocks.push).not.toHaveBeenCalled();
    await user.clear(field);
    await user.type(field, `${PROD}/join/${TOKEN}#${LINK_KEY}`);
    await user.click(screen.getByRole("button", { name: "Abrir convite" }));
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/app/groups/g-manual"));
  });

  it("leaves the camera out on a device that has none", async () => {
    setDevices(["audioinput"]);
    render(<ScanInvitePage />);

    await waitFor(() => expect(screen.queryByTestId("scanner")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Colar link" })).toBeEnabled();
  });

  it("opens the copied link with one tap", async () => {
    mocks.joinByLink.mockResolvedValueOnce({ groupId: "g-pasted", ledgerVersion: 1, eventId: 1 });
    const user = userEvent.setup();
    await navigator.clipboard.writeText(`${PROD}/join/${TOKEN}#${LINK_KEY}`);
    render(<ScanInvitePage />);

    await user.click(screen.getByRole("button", { name: "Colar link" }));

    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/app/groups/g-pasted"));
  });

  it("says when nothing was copied yet", async () => {
    const user = userEvent.setup();
    await navigator.clipboard.writeText("");
    render(<ScanInvitePage />);

    await user.click(screen.getByRole("button", { name: "Colar link" }));

    expect(await screen.findByRole("status")).toHaveTextContent("Você ainda não copiou nenhum link.");
  });

  it("folds the camera away while a code is typed and brings it back after", async () => {
    const user = userEvent.setup();
    render(<ScanInvitePage />);
    const scanner = screen.getByTestId("scanner");
    const field = screen.getByLabelText("Link ou código");

    await user.click(field);
    expect(scanner).toHaveAttribute("data-collapsed", "true");
    await user.type(field, "abc");
    await user.pointer({ keys: "[MouseLeft>]", target: screen.getByRole("button", { name: "Abrir convite" }) });
    expect(field).toHaveFocus();
    expect(scanner).toHaveAttribute("data-collapsed", "true");
    await user.pointer({ keys: "[/MouseLeft]" });

    await user.click(screen.getByRole("button", { name: "Mostrar câmera" }));
    expect(scanner).toHaveAttribute("data-collapsed", "false");
    expect(field).not.toHaveFocus();

    await user.click(field);
    await user.tab();
    await user.tab();
    expect(scanner).toHaveAttribute("data-collapsed", "false");
  });

  it("joins the group and navigates to it when a group invite is scanned", async () => {
    mocks.joinByLink.mockResolvedValueOnce({ groupId: "g-42", ledgerVersion: 3, eventId: 9 });
    render(<ScanInvitePage />);

    await decode(`${PROD}/join/${TOKEN}#${LINK_KEY}`);

    await waitFor(() => {
      expect(mocks.joinByLink).toHaveBeenCalledWith(TOKEN, { linkKey: LINK_KEY });
    });
    await waitFor(() => {
      expect(mocks.push).toHaveBeenCalledWith("/app/groups/g-42");
    });
  });

  it("opens an assignment room without attempting a group join", async () => {
    render(<ScanInvitePage />);

    await decode(`${PROD}/room/${ROOM_ID}#${ROOM_TOKEN}`);

    expect(mocks.push).toHaveBeenCalledWith(`/room/${ROOM_ID}#${ROOM_TOKEN}`);
    expect(mocks.joinByLink).not.toHaveBeenCalled();
  });

  it("shows the invalid-invite hint and resumes scanning when the link is dead", async () => {
    mocks.joinByLink.mockRejectedValueOnce(new RequestError("invalid_link"));
    render(<ScanInvitePage />);

    await decode(`${PROD}/join/${TOKEN}#${LINK_KEY}`);

    expect(await screen.findByRole("status")).toHaveTextContent("Esse convite não é mais válido.");
    expect(toast.error).not.toHaveBeenCalled();
    expect(screen.getByTestId("scanner")).toHaveAttribute("data-paused", "false");
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it("shows the opening status while a scanned group invite is joining", async () => {
    mocks.joinByLink.mockReturnValueOnce(Promise.withResolvers<never>().promise);
    render(<ScanInvitePage />);

    await decode(`${PROD}/join/${TOKEN}#${LINK_KEY}`);

    expect(await screen.findByRole("status")).toHaveTextContent("Abrindo…");
    expect(screen.getByTestId("scanner")).toHaveAttribute("data-paused", "true");
  });

  it("keeps the typed invite button pending while it joins", async () => {
    const user = userEvent.setup();
    mocks.joinByLink.mockReturnValueOnce(Promise.withResolvers<never>().promise);
    render(<ScanInvitePage />);

    await user.type(screen.getByLabelText("Link ou código"), `${PROD}/join/${TOKEN}#${LINK_KEY}`);
    await user.click(screen.getByRole("button", { name: "Abrir convite" }));

    expect(await screen.findByRole("button", { name: "Abrindo…" })).toBeDisabled();
  });

  it("shows the opening status while a scanned profile is looked up", async () => {
    mocks.findPersonByHandle.mockReturnValueOnce(Promise.withResolvers<never>().promise);
    render(<ScanInvitePage />);

    await decode(`${PROD}/u/fulano`);

    expect(await screen.findByRole("status")).toHaveTextContent("Abrindo…");
  });

  it("resumes scanning with a toast when the scanned profile cannot be looked up", async () => {
    mocks.findPersonByHandle.mockRejectedValueOnce(new RequestError("network"));
    render(<ScanInvitePage />);

    await decode(`${PROD}/u/fulano`);

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("Não deu para falar com o servidor. Tente de novo.");
    });
    expect(screen.queryByText("Abrindo…")).toBeNull();
    expect(screen.getByTestId("scanner")).toHaveAttribute("data-paused", "false");
  });

  it("joins through a short link, and asks for the rest when only its code was typed", async () => {
    mocks.joinByLink.mockResolvedValueOnce({ groupId: "g-short", ledgerVersion: 1, eventId: 1 });
    const user = userEvent.setup();
    render(<ScanInvitePage />);

    await user.type(screen.getByLabelText("Link ou código"), "Ab3xK9fQ");
    await user.click(screen.getByRole("button", { name: "Abrir convite" }));
    expect(screen.getByRole("status")).toHaveTextContent(
      "Falta um pedaço do link. Peça o link completo a quem te convidou.",
    );

    await decode(`${PROD}/join/Ab3xK9fQ#AAECAwQFBgcICQoLDA0ODw`);
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/app/groups/g-short"));
    expect(mocks.joinByLink).toHaveBeenCalledExactlyOnceWith("Ab3xK9fQ", { linkKey: "AAECAwQFBgcICQoLDA0ODw" });
  });

  it("asks for the complete link when the scanned invite has no fragment", async () => {
    render(<ScanInvitePage />);

    await decode(`${PROD}/join/${TOKEN}`);

    expect(screen.getByRole("status")).toHaveTextContent(
      "Falta um pedaço do link. Peça o link completo a quem te convidou.",
    );
    expect(mocks.joinByLink).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it("renders the profile action sheet and creates nothing until a tap", async () => {
    mocks.findPersonByHandle.mockResolvedValueOnce({
      id: "user-7",
      handle: "fulano",
      name: "Fulano Silva",
      avatarUrl: null,
      isBot: false,
    });
    mocks.startDirectMessage.mockResolvedValueOnce({ groupId: "g-99", created: true });
    render(<ScanInvitePage />);

    await decode(`${PROD}/u/fulano`);

    expect(await screen.findByText("Fulano Silva")).toBeInTheDocument();
    expect(screen.getByText("@fulano")).toBeInTheDocument();
    expect(mocks.startDirectMessage).not.toHaveBeenCalled();

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Dividir uma conta" }));

    await waitFor(() => {
      expect(mocks.startDirectMessage).toHaveBeenCalledWith("user-7");
    });
    await waitFor(() => {
      expect(mocks.push).toHaveBeenCalledWith("/app/bill/new?dm=user-7&groupId=g-99&type=single_amount");
    });
  });

  it("keeps the tapped profile action pending while its conversation opens", async () => {
    mocks.findPersonByHandle.mockResolvedValueOnce({
      id: "user-7",
      handle: "fulano",
      name: "Fulano Silva",
      avatarUrl: null,
      isBot: false,
    });
    mocks.startDirectMessage.mockReturnValueOnce(Promise.withResolvers<never>().promise);
    render(<ScanInvitePage />);

    await decode(`${PROD}/u/fulano`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Mandar mensagem" }));

    expect(screen.getByRole("button", { name: "Mandar mensagem" })).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("button", { name: "Dividir uma conta" })).toBeDisabled();
  });

  it("keeps the next person's actions locked while the first conversation is still opening", async () => {
    const person = { id: "user-7", handle: "fulano", name: "Fulano Silva", avatarUrl: null, isBot: false };
    mocks.findPersonByHandle.mockResolvedValueOnce(person);
    mocks.findPersonByHandle.mockResolvedValueOnce({
      ...person,
      id: "user-8",
      handle: "beltrana",
      name: "Beltrana Souza",
    });
    mocks.startDirectMessage.mockReturnValueOnce(Promise.withResolvers<never>().promise);
    render(<ScanInvitePage />);
    const user = userEvent.setup();

    await decode(`${PROD}/u/fulano`);
    await user.click(await screen.findByRole("button", { name: "Dividir uma conta" }));
    await user.click(screen.getByRole("button", { name: "Cancelar" }));
    await decode(`${PROD}/u/beltrana`);

    expect(await screen.findByText("Beltrana Souza")).toBeVisible();
    expect(screen.getByRole("button", { name: "Dividir uma conta" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Mandar mensagem" })).toBeDisabled();
  });

  it("toasts when the scanned handle does not resolve", async () => {
    mocks.findPersonByHandle.mockResolvedValueOnce(null);
    render(<ScanInvitePage />);

    await decode(`${PROD}/u/fulano`);

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("Não achamos esse perfil.");
    });
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it("remounts the camera expanded after dismissing a profile submitted by Enter", async () => {
    const user = userEvent.setup();
    mocks.findPersonByHandle.mockResolvedValueOnce({
      id: "user-8",
      handle: "beltrano",
      name: "Beltrano Souza",
      avatarUrl: null,
      isBot: false,
    });
    render(<ScanInvitePage />);

    const field = screen.getByLabelText("Link ou código");
    await user.click(field);
    expect(screen.getByTestId("scanner")).toHaveAttribute("data-collapsed", "true");

    await user.type(field, `${PROD}/u/beltrano{Enter}`);

    expect(await screen.findByText("Beltrano Souza")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Cancelar" }));

    expect(screen.getByTestId("scanner")).toHaveAttribute("data-collapsed", "false");
  });
});
