import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { JoinActions } from "./join-actions";
import type { InvitePreview } from "./invite-preview";
import { joinByLink } from "@/groups/application/join-by-link";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import { openInviteCapsule } from "@/groups/application/group-profile";
import type { InviteProfileV1 } from "@/groups/domain/group-profile";
import { credentialsFromInviteSecret } from "@/keys/infrastructure/invite-secret";
import { startNewSession } from "@/shared/backend/session";

const pushMock = vi.fn();
const session = vi.hoisted(() => vi.fn<() => Promise<string | null>>());
vi.mock("@/account/application/sign-in-listener", () => ({
  currentSessionUserId: session,
  attachAuthListener: () => () => {},
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock }),
}));

vi.mock("@/groups/application/join-by-link", () => ({
  joinByLink: vi.fn(),
}));
vi.mock("@/groups/application/group-profile", () => ({
  openInviteCapsule: vi.fn(),
}));

const joinMock = vi.mocked(joinByLink);
const TOKEN = "T".repeat(32);
const PATH = `/join/${TOKEN}`;

const LINK_KEY = "B".repeat(43);
beforeEach(() => {
  pushMock.mockClear();
  joinMock.mockReset();
  joinMock.mockResolvedValue({ groupId: "group-1", ledgerVersion: 2, eventId: 7 });
  vi.mocked(openInviteCapsule).mockReset();
  vi.mocked(openInviteCapsule).mockResolvedValue({ v: 1, name: "Viagem", avatar: { kind: "initials" } });
  window.sessionStorage.clear();
  session.mockResolvedValue("account");
  window.history.replaceState(null, "", `${PATH}#${LINK_KEY}`);
});

const PREVIEW: InvitePreview = {
  memberCount: 2,
  creatorName: "Alice",
  valid: true,
  groupId: "group-1",
  currentEpoch: 1,
  sealedKeyring: "\\x00",
  profilePreview: { epoch: 1, revision: 1, ct: "\\x0102" },
};

const defaultProps = {
  token: TOKEN,
  userId: "account",
  preview: PREVIEW,
};

describe("JoinActions", () => {
  it("shows a skeleton header until the local capsule opens", async () => {
    const opening = Promise.withResolvers<InviteProfileV1>();
    vi.mocked(openInviteCapsule).mockReturnValueOnce(opening.promise);
    render(<JoinActions {...defaultProps} />);

    expect(screen.getByRole("status", { name: "Abrindo convite…" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Entrar no grupo" })).not.toBeInTheDocument();

    await act(async () => opening.resolve({ v: 1, name: "Viagem", avatar: { kind: "initials" } }));
    expect(await screen.findByRole("heading", { name: "Viagem" })).toBeVisible();
    expect(screen.getByText("VI")).toBeVisible();
    expect(screen.getByRole("button", { name: "Entrar no grupo" })).toBeEnabled();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("uses the emoji from the opened capsule", async () => {
    vi.mocked(openInviteCapsule).mockResolvedValueOnce({ v: 1, name: "Praia", avatar: { kind: "emoji", emoji: "🏖️" } });
    render(<JoinActions {...defaultProps} />);

    expect(await screen.findByRole("heading", { name: "Praia" })).toBeVisible();
    expect(screen.getByText("🏖️")).toBeVisible();
  });

  it("uses the embedded photo without reading a group photo", async () => {
    vi.mocked(openInviteCapsule).mockResolvedValueOnce({
      v: 1,
      name: "Viagem",
      avatar: { kind: "photo", jpeg: "_9j_" },
    });
    render(<JoinActions {...defaultProps} />);

    expect(await screen.findByRole("heading", { name: "Viagem" })).toBeVisible();
    expect(screen.getByAltText("Viagem")).toHaveAttribute("src", "data:image/jpeg;base64,/9j/");
  });

  it("offers a new link without displaying a group name when the capsule fails to open", async () => {
    vi.mocked(openInviteCapsule).mockRejectedValueOnce(new RequestError("invalid_payload"));
    const preview = { ...PREVIEW, groupName: "Nome do servidor" };
    render(<JoinActions {...defaultProps} preview={preview} />);

    expect(await screen.findByRole("heading", { name: "Não deu pra abrir o convite" })).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent("Peça um link novo a quem te convidou.");
    expect(screen.queryByText("Nome do servidor")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Entrar no grupo" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ir pro início" })).toHaveAttribute("href", "/app");
  });

  it.each([
    ["signed out", null, "Entrar no Dividimos", "/auth", 0],
    ["signed in", "account", "Ir pro início", "/app", 1],
  ])("says a dead link is dead and gives a way out when %s", async (_state, userId, exit, href, backButtons) => {
    session.mockResolvedValue(userId);
    render(<JoinActions {...defaultProps} userId={userId} preview={{ ...PREVIEW, valid: false }} />);

    expect(screen.getByRole("heading", { name: "Esse convite não vale mais" })).toBeVisible();
    expect(screen.getByRole("link", { name: exit })).toHaveAttribute("href", href);
    expect(screen.queryAllByRole("button", { name: "Voltar" })).toHaveLength(backButtons);
    expect(screen.queryByText("Viagem")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Entrar no grupo" })).not.toBeInTheDocument();
  });

  it("says who invites and what the app is to someone signed out", async () => {
    session.mockResolvedValue(null);
    render(<JoinActions {...defaultProps} userId={null} />);

    expect(await screen.findByRole("heading", { name: "Viagem" })).toBeVisible();
    expect(screen.getByText("Alice").closest("p")).toHaveTextContent("Alice te convidou pro grupo.");
    expect(screen.getByText("Racha a conta e cada um paga sua parte no Pix.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Voltar" })).not.toBeInTheDocument();
  });

  it("does not show a capsule that finishes opening after an account switch", async () => {
    const opening = Promise.withResolvers<InviteProfileV1>();
    vi.mocked(openInviteCapsule).mockReturnValueOnce(opening.promise);
    render(<JoinActions {...defaultProps} />);
    await vi.waitFor(() => expect(openInviteCapsule).toHaveBeenCalledOnce());

    await act(async () => {
      startNewSession();
      opening.resolve({ v: 1, name: "Viagem", avatar: { kind: "initials" } });
    });

    expect(screen.getByRole("alert")).toHaveTextContent("Abra o convite de novo");
    expect(screen.queryByText("Viagem")).not.toBeInTheDocument();
  });

  it("redirects to auth with next param when login button clicked", async () => {
    session.mockResolvedValue(null);
    const user = userEvent.setup();
    render(<JoinActions {...defaultProps} userId={null} />);

    await user.click(await screen.findByRole("button", { name: "Entrar no grupo" }));
    expect(pushMock).toHaveBeenCalledWith(`/auth?next=${encodeURIComponent(`${PATH}?handoff=1`)}`);
  });

  it("shows the sign-in tap as pending until the auth redirect leaves the page", async () => {
    session.mockResolvedValue(null);
    const user = userEvent.setup();
    render(<JoinActions {...defaultProps} userId={null} />);

    await user.click(await screen.findByRole("button", { name: "Entrar no grupo" }));
    expect(pushMock).toHaveBeenCalledWith(`/auth?next=${encodeURIComponent(`${PATH}?handoff=1`)}`);
    expect(screen.getByRole("button", { name: "Entrando…" })).toBeDisabled();
  });

  it("joins through the sync mutation and redirects to the joined group", async () => {
    const user = userEvent.setup();
    render(<JoinActions {...defaultProps} />);

    await user.click(await screen.findByText("Entrar no grupo"));

    expect(joinMock).toHaveBeenCalledWith(TOKEN, {
      linkKey: LINK_KEY,
      preview: PREVIEW,
      isCurrent: expect.any(Function),
    });
    expect(pushMock).toHaveBeenCalledWith("/app/groups/group-1");
  });

  it("offers the existing group when the invitation belongs to a current member", async () => {
    joinMock.mockResolvedValue({ groupId: "group-1", ledgerVersion: 5, eventId: null });
    const user = userEvent.setup();
    render(<JoinActions {...defaultProps} />);

    await user.click(await screen.findByText("Entrar no grupo"));
    expect(screen.getByRole("status")).toHaveTextContent("Você já faz parte deste grupo.");
    await user.click(screen.getByRole("button", { name: "Abrir grupo" }));
    expect(pushMock).toHaveBeenCalledWith("/app/groups/group-1");
  });

  it("turns into a dead invite when the link stopped working before the tap", async () => {
    joinMock.mockRejectedValue(new RequestError("invalid_link"));
    const user = userEvent.setup();
    render(<JoinActions {...defaultProps} />);

    await user.click(await screen.findByText("Entrar no grupo"));

    expect(pushMock).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Esse convite não vale mais");
    expect(screen.queryByRole("button", { name: "Entrar no grupo" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ir pro início" })).toBeVisible();
  });

  it("explains the refusal when the caller was excluded from the group", async () => {
    joinMock.mockRejectedValue(new RequestError("member_excluded"));
    const user = userEvent.setup();
    render(<JoinActions {...defaultProps} />);

    await user.click(await screen.findByText("Entrar no grupo"));

    expect(screen.getByRole("alert")).toHaveTextContent("Você não pode entrar nesse grupo.");
    expect(screen.queryByRole("button", { name: "Entrar no grupo" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ir pro início" })).toBeVisible();
  });

  it("shows the shared fallback for an unrecognized failure", async () => {
    joinMock.mockRejectedValue(new Error("boom"));
    const user = userEvent.setup();
    render(<JoinActions {...defaultProps} />);

    await user.click(await screen.findByText("Entrar no grupo"));

    expect(screen.getByText(requestErrorMessage(new Error("boom")))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Entrar no grupo" })).toBeEnabled();
  });

  it("takes the fragment's link key out of the address bar and hands it to the join", async () => {
    window.history.replaceState(null, "", `${PATH}#${LINK_KEY}`);
    const user = userEvent.setup();
    render(<JoinActions {...defaultProps} />);

    expect(window.location.hash).toBe("");
    expect(window.location.pathname).toBe(PATH);
    expect(sessionStorage.length).toBe(0);

    await user.click(await screen.findByText("Entrar no grupo"));

    expect(joinMock).toHaveBeenCalledWith(TOKEN, {
      linkKey: LINK_KEY,
      preview: PREVIEW,
      isCurrent: expect.any(Function),
    });
  });

  it("opens a short link with the key its secret makes, and hands the secret to the join", async () => {
    const [code, secret] = ["iaqcX6vy", "AAECAwQFBgcICQoLDA0ODw"];
    window.history.replaceState(null, "", `/join/${code}#${secret}`);
    const user = userEvent.setup();
    render(<JoinActions {...defaultProps} token={code} />);

    await user.click(await screen.findByText("Entrar no grupo"));

    const { key } = await credentialsFromInviteSecret(secret);
    expect(openInviteCapsule).toHaveBeenCalledWith({ groupId: "group-1", linkKey: key, wire: PREVIEW.profilePreview });
    expect(joinMock).toHaveBeenCalledWith(code, { linkKey: secret, preview: PREVIEW, isCurrent: expect.any(Function) });
    expect(window.location.href).toBe(`${window.location.origin}/join/${code}`);
  });

  it("does not open or join a link whose secret belongs to another group's code", async () => {
    const otherCode = "jb3htvH6";
    window.history.replaceState(null, "", `/join/${otherCode}#AAECAwQFBgcICQoLDA0ODw`);
    render(<JoinActions {...defaultProps} token={otherCode} />);

    expect(await screen.findByRole("heading", { name: "Não deu pra abrir o convite" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Entrar no grupo" })).not.toBeInTheDocument();
    expect(openInviteCapsule).not.toHaveBeenCalled();
  });

  it("uses the staged key only on a marked return", async () => {
    session.mockResolvedValue(null);
    const user = userEvent.setup();
    const { unmount } = render(<JoinActions {...defaultProps} userId={null} />);
    await user.click(await screen.findByRole("button", { name: "Entrar no grupo" }));
    expect(pushMock).toHaveBeenCalledWith(`/auth?next=${encodeURIComponent(`${PATH}?handoff=1`)}`);
    unmount();

    session.mockResolvedValue("account");
    window.history.replaceState(null, "", `${PATH}?handoff=1`);
    render(<JoinActions {...defaultProps} />);
    await user.click(await screen.findByText("Entrar no grupo"));

    expect(joinMock).toHaveBeenCalledWith(TOKEN, {
      linkKey: LINK_KEY,
      preview: PREVIEW,
      isCurrent: expect.any(Function),
    });
    expect(window.location.search).toBe("");
    expect(sessionStorage.length).toBe(0);
  });

  it("does not turn a missing marked return into a keyless join", async () => {
    window.history.replaceState(null, "", `${PATH}?handoff=1`);
    render(<JoinActions {...defaultProps} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Abra o convite de novo");
    expect(screen.queryByRole("button", { name: "Entrar no grupo" })).not.toBeInTheDocument();
    expect(joinMock).not.toHaveBeenCalled();
  });

  it("does not use the staged key on an unmarked return", async () => {
    session.mockResolvedValue(null);
    const user = userEvent.setup();
    const { unmount } = render(<JoinActions {...defaultProps} userId={null} />);
    await user.click(await screen.findByRole("button", { name: "Entrar no grupo" }));
    unmount();

    session.mockResolvedValue("account");
    window.history.replaceState(null, "", PATH);
    render(<JoinActions {...defaultProps} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Falta um pedaço do link");
    expect(joinMock).not.toHaveBeenCalled();
  });

  it("shows the incomplete-link alert and never joins when the fragment is missing", async () => {
    window.history.replaceState(null, "", PATH);
    render(<JoinActions {...defaultProps} />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Falta um pedaço do link");
    expect(alert).toHaveTextContent("Peça o link completo a quem te convidou.");
    expect(screen.queryByRole("button", { name: "Entrar no grupo" })).not.toBeInTheDocument();
    expect(joinMock).not.toHaveBeenCalled();
  });
});
