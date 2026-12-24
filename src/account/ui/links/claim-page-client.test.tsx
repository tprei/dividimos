import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { advanceAuthGeneration } from "@/shared/backend/session";
import { claimGuest, previewGuestClaim } from "@/groups/application/claim-guest";
import { ClaimPageClient } from "./claim-page-client";

const mocks = vi.hoisted(() => ({ session: vi.fn<() => Promise<string | null>>(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: mocks.replace }) }));
vi.mock("@/account/application/sign-in-listener", () => ({ currentSessionUserId: mocks.session, attachAuthListener: () => () => {} }));
vi.mock("@/groups/application/claim-guest", () => ({ claimGuest: vi.fn(), previewGuestClaim: vi.fn() }));

const credential = { token: `gst1_${"C".repeat(43)}`, linkKey: "K".repeat(43) };
const link = `/claim#${credential.token}~${credential.linkKey}`;
const preview = {
  kind: "ready", guestId: "guest", displayName: "Dani", expenseTitle: "Almoço", groupName: "Praia",
  shareCents: 500, groupId: "g1", currentEpoch: 1, sealedKeyring: "\\x01",
} as const;
const ack = { groupId: "g1", expenseId: "bill", eventId: 7, ledgerVersion: 2 };

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  history.replaceState(null, "", link);
  mocks.session.mockResolvedValue("owner-a");
  vi.mocked(previewGuestClaim).mockResolvedValue(preview);
  vi.mocked(claimGuest).mockResolvedValue(ack);
});

it.each(["Praia", ""])("renders claim identity with group name %j", async (groupName) => {
  vi.mocked(previewGuestClaim).mockResolvedValueOnce({ ...preview, groupName });
  render(<ClaimPageClient />);

  const guestName = await screen.findByRole("heading", { name: "Dani" });
  if (groupName) {
    expect(screen.getByText(groupName)).toBeVisible();
  } else {
    expect(guestName.parentElement).toHaveTextContent(/^Dani$/);
    expect(guestName.nextElementSibling).toBeNull();
  }
  expect(screen.getByRole("button", { name: "Confirmar participação" })).toBeEnabled();
});

it("stages only on explicit sign-in and claims once on the marked return", async () => {
  mocks.session.mockResolvedValue(null);
  const user = userEvent.setup();
  const { unmount } = render(<ClaimPageClient />);
  const enter = await screen.findByRole("button", { name: "Entrar" });
  expect(previewGuestClaim).toHaveBeenCalledWith(`${credential.token}~${credential.linkKey}`);
  expect(location.hash).toBe("");
  expect(sessionStorage.length).toBe(0);
  await user.click(enter);
  expect(mocks.replace).toHaveBeenCalledWith("/auth?next=%2Fclaim%3Fhandoff%3D1");
  unmount();

  mocks.session.mockResolvedValue("owner-a");
  history.replaceState(null, "", "/claim?handoff=1");
  const returned = render(<ClaimPageClient />);
  await user.click(await screen.findByRole("button", { name: "Confirmar participação" }));
  expect(claimGuest).toHaveBeenCalledWith(credential);
  expect(mocks.replace).toHaveBeenCalledWith("/app/bill/bill");
  expect(location.search).toBe("");
  expect(sessionStorage.length).toBe(0);
  returned.unmount();

  history.replaceState(null, "", "/claim?handoff=1");
  render(<ClaimPageClient />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Reabra o link do convite.");
});

it("shows the sign-in button as pending until the auth redirect leaves the page", async () => {
  mocks.session.mockResolvedValue(null);
  const user = userEvent.setup();
  render(<ClaimPageClient />);
  await user.click(await screen.findByRole("button", { name: "Entrar" }));
  expect(mocks.replace).toHaveBeenCalledWith("/auth?next=%2Fclaim%3Fhandoff%3D1");
  expect(screen.getByRole("button", { name: "Entrando…" })).toBeDisabled();
});

it("ignores a late claim across an account switch and only accepts a fresh link", async () => {
  const pending = Promise.withResolvers<typeof ack>();
  vi.mocked(claimGuest).mockReturnValueOnce(pending.promise);
  const user = userEvent.setup();
  render(<ClaimPageClient />);
  await user.click(await screen.findByRole("button", { name: "Confirmar participação" }));
  expect(claimGuest).toHaveBeenCalledOnce();

  mocks.session.mockResolvedValue("owner-b");
  await act(async () => {
    advanceAuthGeneration();
    pending.resolve(ack);
  });
  expect(screen.getByRole("alert")).toHaveTextContent("Reabra o link do convite.");
  expect(mocks.replace).not.toHaveBeenCalled();
  expect(sessionStorage.length).toBe(0);

  act(() => {
    history.replaceState(null, "", link);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
  expect(await screen.findByRole("button", { name: "Confirmar participação" })).toBeEnabled();
});

it("explains an incomplete link and offers neither sign-in nor claim", async () => {
  history.replaceState(null, "", `/claim#${credential.token}`);
  vi.mocked(previewGuestClaim).mockResolvedValue({ kind: "invalid_link" });
  render(<ClaimPageClient />);
  expect(
    await screen.findByText("Esse link está incompleto. Peça o link completo a quem te convidou."),
  ).toBeVisible();
  expect(previewGuestClaim).toHaveBeenCalledWith(credential.token);
  expect(screen.queryByRole("button", { name: "Entrar" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Confirmar participação" })).not.toBeInTheDocument();
  expect(claimGuest).not.toHaveBeenCalled();
  expect(sessionStorage.length).toBe(0);
});
