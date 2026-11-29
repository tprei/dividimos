import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { JoinActions } from "./join-actions";
import { joinViaLink } from "@/lib/sync/mutations-group";
import { LedgerError, ledgerErrorMessage } from "@/lib/sync/errors";

const pushMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock }),
}));

vi.mock("@/lib/sync/mutations-group", () => ({
  joinViaLink: vi.fn(),
}));

const joinMock = vi.mocked(joinViaLink);

beforeEach(() => {
  pushMock.mockClear();
  joinMock.mockReset();
  joinMock.mockResolvedValue({ groupId: "group-1", ledgerVersion: 2, eventId: 7 });
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/join/abc-123");
});

const LINK_KEY = "B".repeat(43);
const PREVIEW = { groupId: "group-1", currentEpoch: 1, sealedKeyring: "\\x00" };

const defaultProps = {
  token: "abc-123",
  isAuthenticated: true,
  preview: PREVIEW,
};

describe("JoinActions", () => {

  it("redirects to auth with next param when login button clicked", async () => {
    const user = userEvent.setup();
    render(
      <JoinActions
        {...defaultProps}
        isAuthenticated={false}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Entrar no grupo" }));
    expect(pushMock).toHaveBeenCalledWith("/auth?next=%2Fjoin%2Fabc-123");
  });


  it("joins through the sync mutation and redirects to the joined group", async () => {
    const user = userEvent.setup();
    render(<JoinActions {...defaultProps} />);

    await user.click(screen.getByText("Entrar no grupo"));

    expect(joinMock).toHaveBeenCalledWith("abc-123", null, PREVIEW);
    expect(pushMock).toHaveBeenCalledWith("/app/groups/group-1");
  });

  it("offers the existing group when the invitation belongs to a current member", async () => {
    joinMock.mockResolvedValue({ groupId: "group-1", ledgerVersion: 5, eventId: null });
    const user = userEvent.setup();
    render(<JoinActions {...defaultProps} />);

    await user.click(screen.getByText("Entrar no grupo"));
    expect(screen.getByRole("status")).toHaveTextContent("Você já faz parte deste grupo.");
    await user.click(screen.getByRole("button", { name: "Abrir grupo" }));
    expect(pushMock).toHaveBeenCalledWith("/app/groups/group-1");
  });

  it("shows the ledger message for an invalid link and re-enables the button", async () => {
    joinMock.mockRejectedValue(new LedgerError("invalid_link"));
    const user = userEvent.setup();
    render(<JoinActions {...defaultProps} />);

    await user.click(screen.getByText("Entrar no grupo"));

    expect(pushMock).not.toHaveBeenCalled();
    expect(screen.getByText("Esse convite não é mais válido.")).toBeInTheDocument();
    expect(screen.getByText("Entrar no grupo")).toBeEnabled();
  });

  it("explains the refusal when the caller was excluded from the group", async () => {
    joinMock.mockRejectedValue(new LedgerError("member_excluded"));
    const user = userEvent.setup();
    render(<JoinActions {...defaultProps} />);

    await user.click(screen.getByText("Entrar no grupo"));

    expect(screen.getByText("Não foi possível incluir essa pessoa nessa interação.")).toBeInTheDocument();
  });

  it("shows the shared fallback for an unrecognized failure", async () => {
    joinMock.mockRejectedValue(new Error("boom"));
    const user = userEvent.setup();
    render(<JoinActions {...defaultProps} />);

    await user.click(screen.getByText("Entrar no grupo"));

    expect(
      screen.getByText(ledgerErrorMessage(new Error("boom"))),
    ).toBeInTheDocument();
  });

  it("takes the fragment's link key out of the address bar and hands it to the join", async () => {
    window.history.replaceState(null, "", `/join/abc-123#${LINK_KEY}`);
    const user = userEvent.setup();
    render(<JoinActions {...defaultProps} />);

    expect(window.location.hash).toBe("");
    expect(window.location.pathname).toBe("/join/abc-123");

    await user.click(screen.getByText("Entrar no grupo"));

    expect(joinMock).toHaveBeenCalledWith("abc-123", LINK_KEY, PREVIEW);
  });

  it("keeps the link key through sign-in without putting it in the redirect", async () => {
    window.history.replaceState(null, "", `/join/abc-123#${LINK_KEY}`);
    const user = userEvent.setup();
    const { unmount } = render(<JoinActions {...defaultProps} isAuthenticated={false} />);
    await user.click(screen.getByRole("button", { name: "Entrar no grupo" }));
    expect(pushMock).toHaveBeenCalledWith("/auth?next=%2Fjoin%2Fabc-123");
    unmount();

    window.history.replaceState(null, "", "/join/abc-123");
    render(<JoinActions {...defaultProps} />);
    await user.click(screen.getByText("Entrar no grupo"));

    expect(joinMock).toHaveBeenCalledWith("abc-123", LINK_KEY, PREVIEW);
    expect(window.sessionStorage.length).toBe(0);
  });
});
