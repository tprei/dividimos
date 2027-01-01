import { act, render, screen } from "@testing-library/react";
import { RequestError } from "@/shared/kernel/request-error";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { claimGuest, previewGuestClaim } from "@/groups/application/claim-guest";
import { ClaimPageClient } from "./claim-page-client";
import { startNewSession } from "@/shared/backend/session";
import { router } from "@/test/next-navigation";

const mocks = vi.hoisted(() => ({ session: vi.fn<() => Promise<string | null>>() }));
vi.mock("@/account/application/sign-in-listener", () => ({
  currentSessionUserId: mocks.session,
  attachAuthListener: () => () => {},
}));
vi.mock("@/groups/application/claim-guest", () => ({ claimGuest: vi.fn(), previewGuestClaim: vi.fn() }));

const credential = { token: `gst1_${"C".repeat(43)}`, linkKey: "K".repeat(43) };
const link = `/claim#${credential.token}~${credential.linkKey}`;
const preview = {
  kind: "ready",
  guestId: "guest",
  displayName: "Dani",
  groupName: "Praia",
  billCount: 1,
  numbers: { expenseTitle: "Almoço", shareCents: 500, owedCents: 500 },
  shownAtSeq: 4,
  groupId: "g1",
  currentEpoch: 1,
  sealedKeyring: "\\x01",
} as const;
const ack = { groupId: "g1", expenseId: "bill", eventId: 7, ledgerVersion: 2 };

beforeEach(() => {
  sessionStorage.clear();
  history.replaceState(null, "", link);
  mocks.session.mockResolvedValue("owner-a");
  vi.mocked(previewGuestClaim).mockResolvedValue(preview);
  vi.mocked(claimGuest).mockResolvedValue(ack);
});

it.each([
  ["Praia", /^Convite pra Dani, do grupo Praia$/],
  ["", /^Convite pra Dani$/],
])("names the bill, the guest and the share with group name %j", async (groupName, sentence) => {
  vi.mocked(previewGuestClaim).mockResolvedValueOnce({ ...preview, groupName });
  render(<ClaimPageClient />);

  expect(await screen.findByRole("heading", { name: "Almoço" })).toBeVisible();
  expect(screen.getByText("Dani").closest("p")).toHaveTextContent(sentence);
  expect(screen.getByRole("definition")).toHaveTextContent(/^R\$\s5,00$/);
  expect(screen.getByRole("button", { name: "Confirmar minha parte" })).toBeEnabled();
});

it("speaks for the group once the guest is on several bills, and takes them there", async () => {
  vi.mocked(previewGuestClaim).mockResolvedValue({
    ...preview,
    billCount: 14,
    numbers: { ...preview.numbers, owedCents: 32_000 },
  });
  const user = userEvent.setup();
  render(<ClaimPageClient />);

  expect(await screen.findByRole("heading", { name: "Praia" })).toBeVisible();
  expect(screen.getByText("Dani").closest("p")).toHaveTextContent(/^Convite pra Dani$/);
  expect(screen.getByRole("term")).toHaveTextContent("Falta acertar em 14 contas");
  expect(screen.getByRole("definition")).toHaveTextContent(/^R\$\s320,00$/);
  expect(screen.queryByText("Almoço")).not.toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "Confirmar minha parte" }));
  expect(router.replace).toHaveBeenCalledWith("/app/groups/g1");
});

it("says there is nothing left to pay", async () => {
  vi.mocked(previewGuestClaim).mockResolvedValue({
    ...preview,
    billCount: 3,
    numbers: { ...preview.numbers, owedCents: 0 },
  });
  render(<ClaimPageClient />);

  expect(await screen.findByText("Tudo acertado")).toBeVisible();
  expect(screen.getByRole("term")).toHaveTextContent("3 contas");
  expect(screen.queryByText(/R\$/)).not.toBeInTheDocument();
});

it("says there is nothing to pay to a guest whose only bill records money they got back", async () => {
  vi.mocked(previewGuestClaim).mockResolvedValue({
    ...preview,
    billCount: 1,
    numbers: { expenseTitle: "Devolução pra Dani", shareCents: 0, owedCents: 0 },
  });
  render(<ClaimPageClient />);

  expect(await screen.findByText("Tudo acertado")).toBeVisible();
  expect(screen.getByRole("heading", { name: "Praia" })).toBeVisible();
  expect(screen.getByRole("term")).toHaveTextContent("1 conta");
  expect(screen.queryByText(/R\$|Devolução|Sua parte/)).not.toBeInTheDocument();
});

it.each([
  { billCount: 3, bills: "3 contas", landing: "/app/groups/g1" },
  { billCount: 1, bills: "1 conta", landing: "/app/bill/bill" },
])(
  "shows no amount or bill once something changed after the link was made ($bills)",
  async ({ billCount, bills, landing }) => {
    vi.mocked(previewGuestClaim).mockResolvedValue({ ...preview, billCount, numbers: null });
    const user = userEvent.setup();
    render(<ClaimPageClient />);

    expect(await screen.findByRole("heading", { name: "Praia" })).toBeVisible();
    expect(screen.getByText("Dani").closest("p")).toHaveTextContent(/^Convite pra Dani$/);
    expect(screen.getByText(bills)).toBeVisible();
    expect(screen.queryByText(/R\$|Almoço|Tudo acertado/)).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Confirmar minha parte" }));
    expect(router.replace).toHaveBeenCalledWith(landing);
  },
);

it("tries the link again after the connection failed", async () => {
  vi.mocked(previewGuestClaim).mockRejectedValueOnce(new RequestError("network"));
  const user = userEvent.setup();
  render(<ClaimPageClient />);

  expect(await screen.findByRole("alert")).toHaveTextContent("Não deu pra abrir o convite");
  await user.click(screen.getByRole("button", { name: "Tentar de novo" }));

  expect(await screen.findByRole("heading", { name: "Almoço" })).toBeVisible();
});

it("shows what changed and waits for another tap when a bill was added after the page opened", async () => {
  const answer = Promise.withResolvers<typeof grown>();
  const grown = { ...preview, billCount: 2, numbers: null, shownAtSeq: 9 };
  vi.mocked(previewGuestClaim).mockResolvedValueOnce(preview).mockReturnValueOnce(answer.promise);
  vi.mocked(claimGuest).mockRejectedValueOnce(new RequestError("stale_version"));
  const user = userEvent.setup();
  render(<ClaimPageClient />);
  await user.click(await screen.findByRole("button", { name: "Confirmar minha parte" }));

  expect(await screen.findByRole("status")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Confirmar minha parte" })).not.toBeInTheDocument();
  await act(async () => answer.resolve(grown));

  expect(await screen.findByRole("alert")).toHaveTextContent("As contas mudaram agora. Confira de novo.");
  expect(screen.getByText("2 contas")).toBeVisible();
  expect(claimGuest).toHaveBeenCalledTimes(1);
  expect(router.replace).not.toHaveBeenCalled();

  await user.click(screen.getByRole("button", { name: "Confirmar minha parte" }));
  expect(claimGuest).toHaveBeenLastCalledWith(credential, 9);
  expect(router.replace).toHaveBeenCalledWith("/app/groups/g1");
});

it("says a share was already confirmed when someone else got there first", async () => {
  vi.mocked(claimGuest).mockRejectedValueOnce(new RequestError("guest_already_claimed"));
  const user = userEvent.setup();
  render(<ClaimPageClient />);
  await user.click(await screen.findByRole("button", { name: "Confirmar minha parte" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("Essa parte já foi confirmada");
  expect(screen.getByRole("link", { name: "Ir pro início" })).toHaveAttribute("href", "/app");
  expect(screen.queryByRole("button", { name: "Confirmar minha parte" })).not.toBeInTheDocument();
});

it("stages only on explicit sign-in and claims once on the marked return", async () => {
  mocks.session.mockResolvedValue(null);
  const user = userEvent.setup();
  const { unmount } = render(<ClaimPageClient />);
  const enter = await screen.findByRole("button", { name: "Entrar pra confirmar" });
  expect(previewGuestClaim).toHaveBeenCalledWith(`${credential.token}~${credential.linkKey}`);
  expect(location.hash).toBe("");
  expect(sessionStorage.length).toBe(0);
  await user.click(enter);
  expect(router.replace).toHaveBeenCalledWith("/auth?next=%2Fclaim%3Fhandoff%3D1");
  unmount();

  mocks.session.mockResolvedValue("owner-a");
  history.replaceState(null, "", "/claim?handoff=1");
  const returned = render(<ClaimPageClient />);
  await user.click(await screen.findByRole("button", { name: "Confirmar minha parte" }));
  expect(claimGuest).toHaveBeenCalledWith(credential, 4);
  expect(router.replace).toHaveBeenCalledWith("/app/bill/bill");
  expect(location.search).toBe("");
  expect(sessionStorage.length).toBe(0);
  returned.unmount();

  history.replaceState(null, "", "/claim?handoff=1");
  render(<ClaimPageClient />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Abra o convite de novo");
  expect(screen.getByRole("button", { name: "Voltar" })).toBeEnabled();
});

it("shows the sign-in button as pending until the auth redirect leaves the page", async () => {
  mocks.session.mockResolvedValue(null);
  const user = userEvent.setup();
  render(<ClaimPageClient />);
  await user.click(await screen.findByRole("button", { name: "Entrar pra confirmar" }));
  expect(router.replace).toHaveBeenCalledWith("/auth?next=%2Fclaim%3Fhandoff%3D1");
  expect(screen.getByRole("button", { name: "Entrando…" })).toBeDisabled();
});

it("ignores a late claim across an account switch and only accepts a fresh link", async () => {
  const pending = Promise.withResolvers<typeof ack>();
  vi.mocked(claimGuest).mockReturnValueOnce(pending.promise);
  const user = userEvent.setup();
  render(<ClaimPageClient />);
  await user.click(await screen.findByRole("button", { name: "Confirmar minha parte" }));
  expect(claimGuest).toHaveBeenCalledOnce();

  mocks.session.mockResolvedValue("owner-b");
  await act(async () => {
    startNewSession();
    pending.resolve(ack);
  });
  expect(screen.getByRole("alert")).toHaveTextContent("Abra o convite de novo");
  expect(router.replace).not.toHaveBeenCalled();
  expect(sessionStorage.length).toBe(0);

  act(() => {
    history.replaceState(null, "", link);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
  expect(await screen.findByRole("button", { name: "Confirmar minha parte" })).toBeEnabled();
});

it("opens and claims through a short link", async () => {
  const secret = "AAECAwQFBgcICQoLDA0ODw";
  history.replaceState(null, "", `/claim#${secret}`);
  const user = userEvent.setup();
  render(<ClaimPageClient />);

  await user.click(await screen.findByRole("button", { name: "Confirmar minha parte" }));

  expect(previewGuestClaim).toHaveBeenCalledWith(secret);
  expect(claimGuest).toHaveBeenCalledExactlyOnceWith({ token: null, linkKey: secret }, 4);
  expect(location.href).toBe(`${location.origin}/claim`);
});

it("explains an incomplete link and offers neither sign-in nor claim", async () => {
  history.replaceState(null, "", `/claim#${credential.token}`);
  vi.mocked(previewGuestClaim).mockResolvedValue({ kind: "invalid_link" });
  render(<ClaimPageClient />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Falta um pedaço do link");
  expect(previewGuestClaim).toHaveBeenCalledWith(credential.token);
  expect(screen.getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual(["Voltar"]);
  expect(claimGuest).not.toHaveBeenCalled();
  expect(sessionStorage.length).toBe(0);
});
