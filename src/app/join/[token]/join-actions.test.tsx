import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { JoinActions } from "./join-actions";
import { joinViaLink } from "@/lib/sync/mutations-group";
import { LedgerError, ledgerErrorMessage } from "@/lib/sync/errors";

const pushMock = vi.fn();
const session = vi.hoisted(() => vi.fn<() => Promise<string | null>>());
vi.mock("@/lib/sync/auth", () => ({ currentSessionUserId: session, attachAuthListener: () => () => {} }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock }),
}));

vi.mock("@/lib/sync/mutations-group", () => ({
  joinViaLink: vi.fn(),
}));

const joinMock = vi.mocked(joinViaLink);
const TOKEN = "T".repeat(32);
const PATH = `/join/${TOKEN}`;

const LINK_KEY = "B".repeat(43);
beforeEach(() => {
  pushMock.mockClear();
  joinMock.mockReset();
  joinMock.mockResolvedValue({ groupId: "group-1", ledgerVersion: 2, eventId: 7 });
  window.sessionStorage.clear();
  session.mockResolvedValue("account");
  window.history.replaceState(null, "", `${PATH}#${LINK_KEY}`);
});

const PREVIEW = { groupId: "group-1", currentEpoch: 1, sealedKeyring: "\\x00" };

const defaultProps = {
  token: TOKEN,
  userId: "account",
  preview: PREVIEW,
};

describe("JoinActions", () => {

  it("redirects to auth with next param when login button clicked", async () => {
    session.mockResolvedValue(null);
    const user = userEvent.setup();
    render(<JoinActions {...defaultProps} userId={null} />);

    await user.click(await screen.findByRole("button", { name: "Entrar no grupo" }));
    expect(pushMock).toHaveBeenCalledWith(`/auth?next=${encodeURIComponent(`${PATH}?handoff=1`)}`);
  });


  it("joins through the sync mutation and redirects to the joined group", async () => {
    const user = userEvent.setup();
    render(<JoinActions {...defaultProps} />);

    await user.click(await screen.findByText("Entrar no grupo"));

    expect(joinMock).toHaveBeenCalledWith(TOKEN, { linkKey: LINK_KEY, preview: PREVIEW, isCurrent: expect.any(Function) });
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

  it("shows the ledger message for an invalid link and re-enables the button", async () => {
    joinMock.mockRejectedValue(new LedgerError("invalid_link"));
    const user = userEvent.setup();
    render(<JoinActions {...defaultProps} />);

    await user.click(await screen.findByText("Entrar no grupo"));

    expect(pushMock).not.toHaveBeenCalled();
    expect(screen.getByText("Esse convite não é mais válido.")).toBeInTheDocument();
    expect(screen.getByText("Entrar no grupo")).toBeEnabled();
  });

  it("explains the refusal when the caller was excluded from the group", async () => {
    joinMock.mockRejectedValue(new LedgerError("member_excluded"));
    const user = userEvent.setup();
    render(<JoinActions {...defaultProps} />);

    await user.click(await screen.findByText("Entrar no grupo"));

    expect(screen.getByText("Não foi possível incluir essa pessoa nessa interação.")).toBeInTheDocument();
  });

  it("shows the shared fallback for an unrecognized failure", async () => {
    joinMock.mockRejectedValue(new Error("boom"));
    const user = userEvent.setup();
    render(<JoinActions {...defaultProps} />);

    await user.click(await screen.findByText("Entrar no grupo"));

    expect(
      screen.getByText(ledgerErrorMessage(new Error("boom"))),
    ).toBeInTheDocument();
  });

  it("takes the fragment's link key out of the address bar and hands it to the join", async () => {
    window.history.replaceState(null, "", `${PATH}#${LINK_KEY}`);
    const user = userEvent.setup();
    render(<JoinActions {...defaultProps} />);

    expect(window.location.hash).toBe("");
    expect(window.location.pathname).toBe(PATH);
    expect(sessionStorage.length).toBe(0);

    await user.click(await screen.findByText("Entrar no grupo"));

    expect(joinMock).toHaveBeenCalledWith(TOKEN, { linkKey: LINK_KEY, preview: PREVIEW, isCurrent: expect.any(Function) });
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

    expect(joinMock).toHaveBeenCalledWith(TOKEN, { linkKey: LINK_KEY, preview: PREVIEW, isCurrent: expect.any(Function) });
    expect(window.location.search).toBe("");
    expect(sessionStorage.length).toBe(0);
  });

  it("does not turn a missing marked return into a keyless join", async () => {
    window.history.replaceState(null, "", `${PATH}?handoff=1`);
    render(<JoinActions {...defaultProps} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Reabra o link do convite.");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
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
    expect(await screen.findByRole("alert")).toHaveTextContent("Esse link está incompleto. Peça o link completo a quem te convidou.");
    expect(joinMock).not.toHaveBeenCalled();
  });

  it("shows the incomplete-link alert and never joins when the fragment is missing", async () => {
    window.history.replaceState(null, "", PATH);
    render(<JoinActions {...defaultProps} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Esse link está incompleto. Peça o link completo a quem te convidou.");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(joinMock).not.toHaveBeenCalled();
  });
});
