import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useSyncExternalStore } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { LedgerReadStatus } from "@/ledger/domain/read-status";
import type { SettlementMutationAck } from "@/settlements/application/save-payment";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { pngFile, shareImage } from "@/test/shared-image";
import { balance, me, namedMember, readyReads, snapshot } from "@/test/store-fixtures";
import SharePage from "./page";

const URL_CHANGE = "test:url-change";
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }));
const recordSettlement = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(useSyncExternalStore(subscribeToUrl, () => window.location.search)),
}));
vi.mock("@/settlements/application/save-payment", () => ({ recordSettlement }));
vi.mock("react-hot-toast", () => ({ default: toast }));

function subscribeToUrl(changed: () => void) {
  window.addEventListener("popstate", changed);
  window.addEventListener(URL_CHANGE, changed);
  return () => {
    window.removeEventListener("popstate", changed);
    window.removeEventListener(URL_CHANGE, changed);
  };
}

/** Next syncs history.pushState/replaceState into useSearchParams; so does this. */
function syncHistoryWithSearchParams() {
  for (const method of ["pushState", "replaceState"] as const) {
    const original = window.history[method].bind(window.history);
    vi.spyOn(window.history, method).mockImplementation((data, unused, url) => {
      original(data, unused, url);
      window.dispatchEvent(new Event(URL_CHANGE));
    });
  }
}

const ACK: SettlementMutationAck = { groupId: "bar", ledgerVersion: 2, eventId: 1, settlementId: "s1" };
const mine = namedMember(me.id, "accepted", me.name);

function group(id: string, name: string, overrides: Partial<GroupSnapshot>): GroupSnapshot {
  return snapshot(id, { ...overrides, group: { ...snapshot(id).group, name } });
}

/** I owe Caio 42 at the bar. Nina and the guest Leo owe me on the trip, where Bia is even. */
const bar = group("bar", "Bar de quinta", {
  members: [mine, namedMember("caio", "accepted", "Caio Nunes"), namedMember("rafa", "accepted", "Rafa Moreira")],
  balances: [balance(me.id, -4_200), balance("caio", 4_200)],
});
const trip = group("trip", "Viagem", {
  members: [mine, namedMember("nina", "accepted", "Nina Teles"), namedMember("bia", "accepted", "Bia Ferraz")],
  guests: [{ id: "leo", displayName: "Leo", expenseId: "e1", billCount: 1 }],
  balances: [
    balance(me.id, 11_000),
    balance("nina", -8_000),
    { kind: "guest", participantId: "leo", netCents: -3_000 },
  ],
});

function openWith(
  groups: GroupSnapshot[],
  ledgerRead: Record<string, LedgerReadStatus> = readyReads(...groups.map(({ group: { id } }) => id)),
) {
  useAppStore.setState({
    me,
    hydrated: true,
    bootstrapStatus: "ready",
    groups: Object.fromEntries(groups.map((entry) => [entry.group.id, entry])),
    groupOrder: groups.map((entry) => entry.group.id),
    ledgerRead,
  });
}

const button = (name: string | RegExp) => screen.findByRole("button", { name });
const sheet = () => within(screen.getByTestId("group-payment-sheet"));

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  window.history.replaceState(null, "", "/app/share");
  syncHistoryWithSearchParams();
  useAppStore.getState().reset();
  openWith([bar, trip]);
  recordSettlement.mockResolvedValue(ACK);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the image another app shared", () => {
  it("is asked about before anything is done with it", async () => {
    const answer = Promise.withResolvers<Response | undefined>();
    vi.stubGlobal("caches", { match: () => answer.promise, delete: vi.fn() });
    render(<SharePage />);

    expect(screen.getByRole("status", { name: "Carregando" })).toBeInTheDocument();
    expect(screen.queryByText("Uma conta")).not.toBeInTheDocument();
    answer.resolve(new Response(pngFile(), { headers: { "X-Shared-At": String(Date.now()) } }));

    expect(await button(/^Uma conta/)).toBeEnabled();
    expect(screen.getByRole("img", { name: "Imagem que você compartilhou" })).toHaveAttribute(
      "src",
      expect.stringMatching(/^blob:/),
    );
    expect(await button(/^Eu recebi um Pix de/)).toBeEnabled();
    expect(await button(/^Eu mandei um Pix para/)).toBeEnabled();
  });

  it("goes to the bill and stays on the device for the way back", async () => {
    const device = shareImage(pngFile());
    const user = userEvent.setup();
    render(<SharePage />);

    await user.click(await button(/^Uma conta/));

    expect(router.push).toHaveBeenCalledExactlyOnceWith("/app/bill/new?shared=true");
    expect(device.kept()).toBe(true);
  });

  it("registers a Pix I sent, says so and leaves the device", async () => {
    const device = shareImage(pngFile());
    const user = userEvent.setup();
    render(<SharePage />);

    await user.click(await button(/^Eu mandei um Pix para/));
    expect(screen.queryByText("Nina Teles")).not.toBeInTheDocument();
    await user.click(await button(/Caio Nunes/));

    expect(sheet().getByRole("heading", { name: "Eu mandei um Pix para Caio Nunes" })).toBeInTheDocument();
    expect(recordSettlement).not.toHaveBeenCalled();
    await user.click(sheet().getByTestId("group-payment-confirm"));

    expect(await screen.findByRole("heading", { name: "Pagamento registrado" })).toBeInTheDocument();
    expect(recordSettlement).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        groupId: "bar",
        from: { kind: "user", id: me.id },
        toUserId: "caio",
        amountCents: 4_200,
        allowOverpay: false,
      }),
    );
    expect(toast.success).not.toHaveBeenCalled();
    await waitFor(() => expect(device.kept()).toBe(false));

    await user.click(await button("Fechar"));
    await waitFor(() => expect(router.replace).toHaveBeenCalledExactlyOnceWith("/app"));
    expect(window.location.search).toBe("");
  });

  it("registers a Pix I got, from someone in the group or from a guest", async () => {
    shareImage(pngFile());
    const user = userEvent.setup();
    render(<SharePage />);

    await user.click(await button(/^Eu recebi um Pix de/));
    expect(screen.queryByText("Caio Nunes")).not.toBeInTheDocument();
    expect(await button(/Leo Convidado em Viagem/)).toBeEnabled();
    await user.click(await button(/Nina Teles/));
    expect(sheet().getByRole("heading", { name: "Eu recebi um Pix de Nina Teles" })).toBeInTheDocument();
    await user.click(sheet().getByRole("button", { name: /^Metade/ }));
    await user.click(sheet().getByTestId("group-payment-confirm"));

    await screen.findByRole("heading", { name: "Pagamento registrado" });
    expect(recordSettlement).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        groupId: "trip",
        from: { kind: "user", id: "nina" },
        toUserId: me.id,
        amountCents: 4_000,
      }),
    );
  });

  it("goes to the other side in one tap, and back to the question from there", async () => {
    shareImage(pngFile());
    const user = userEvent.setup();
    render(<SharePage />);

    await user.click(await button(/^Eu mandei um Pix para/));
    await user.click(await button("Não, eu recebi"));
    expect(await button(/Nina Teles/)).toBeInTheDocument();
    expect(screen.queryByText("Caio Nunes")).not.toBeInTheDocument();

    await user.click(await button("Voltar"));
    expect(await button(/^Uma conta/)).toBeInTheDocument();
    expect(await button(/^Eu recebi um Pix de/)).toHaveFocus();
  });

  it("keeps the comprovante on screen when the payment is refused", async () => {
    const device = shareImage(pngFile());
    recordSettlement.mockRejectedValue(new RequestError("network"));
    const user = userEvent.setup();
    render(<SharePage />);

    await user.click(await button(/^Eu mandei um Pix para/));
    await user.click(await button(/Caio Nunes/));
    await user.click(sheet().getByTestId("group-payment-confirm"));

    expect(await screen.findByTestId("group-payment-error")).toBeInTheDocument();
    expect(sheet().getByRole("region", { name: "Comprovante" })).toBeInTheDocument();
    expect(device.kept()).toBe(true);
    recordSettlement.mockResolvedValue(ACK);
    await user.click(sheet().getByTestId("group-payment-confirm"));

    await screen.findByRole("heading", { name: "Pagamento registrado" });
    const [[first], [second]] = recordSettlement.mock.calls;
    expect(second.operationId).toBe(first.operationId);
  });

  it("offers someone I owe nothing, group by group", async () => {
    shareImage(pngFile());
    const user = userEvent.setup();
    render(<SharePage />);

    await user.click(await button(/^Eu mandei um Pix para/));
    await user.click(await button("Outra pessoa"));

    expect(
      within(await screen.findByRole("region", { name: "Bar de quinta" })).getByRole("button", {
        name: /Rafa Moreira/,
      }),
    ).toBeEnabled();
    expect(
      within(screen.getByRole("region", { name: "Viagem" }))
        .getAllByRole("button")
        .map((row) => row.textContent),
    ).toEqual([expect.stringContaining("Bia Ferraz"), expect.stringContaining("Nina Teles")]);
    expect(screen.queryByText("Caio Nunes")).not.toBeInTheDocument();

    await user.click(await button(/Nina Teles/));
    expect(sheet().getByTestId("group-payment-settled")).toHaveTextContent(
      "Nesse grupo, Nina é quem te deve R$ 80,00.",
    );
  });

  it("puts first who I just copied a Pix from", async () => {
    const second = group("floripa", "Floripa", {
      members: [mine, namedMember("duda", "accepted", "Duda Lins")],
      balances: [balance(me.id, -32_000), balance("duda", 32_000)],
    });
    openWith([bar, second]);
    useAppStore.setState({
      copiedPix: [{ groupId: "floripa", counterpartyId: "duda", copiedAt: new Date().toISOString(), cents: 32_000 }],
    });
    shareImage(pngFile());
    const user = userEvent.setup();
    render(<SharePage />);

    await user.click(await button(/^Eu mandei um Pix para/));

    const rows = (await screen.findAllByRole("button", { name: /R\$/ })).map((row) => row.textContent);
    expect(rows).toEqual([expect.stringContaining("Duda Lins"), expect.stringContaining("Caio Nunes")]);
  });
});

describe("while the balances are not all there", () => {
  it("waits for them before saying there is nobody", async () => {
    openWith([bar], {});
    shareImage(pngFile());
    const user = userEvent.setup();
    render(<SharePage />);

    await user.click(await button(/^Eu mandei um Pix para/));
    expect(screen.getByRole("status", { name: "Carregando saldos" })).toBeInTheDocument();
    expect(screen.queryByText("Você não está devendo pra ninguém.")).not.toBeInTheDocument();
    expect(screen.queryByText("Rafa Moreira")).not.toBeInTheDocument();

    act(() => {
      useAppStore.setState({ ledgerRead: readyReads("bar") });
    });
    expect(await button(/Caio Nunes/)).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Carregando saldos" })).not.toBeInTheDocument();
  });

  it("shows who it knows and offers to try the others again", async () => {
    openWith([bar, trip], { ...readyReads("bar"), trip: { kind: "error" } as LedgerReadStatus });
    shareImage(pngFile());
    const user = userEvent.setup();
    render(<SharePage />);

    await user.click(await button(/^Eu mandei um Pix para/));

    expect(await button(/Caio Nunes/)).toBeInTheDocument();
    expect(await button("Tentar de novo")).toBeInTheDocument();
  });

  it("goes straight to the people when nothing is owed", async () => {
    openWith([trip]);
    shareImage(pngFile());
    const user = userEvent.setup();
    render(<SharePage />);

    await user.click(await button(/^Eu mandei um Pix para/));

    expect(screen.getByText("Você não está devendo pra ninguém.")).toBeInTheDocument();
    expect(await button(/Bia Ferraz/)).toBeInTheDocument();
  });

  it("says a group is needed when there is nobody to register it with", async () => {
    openWith([]);
    shareImage(pngFile());
    const user = userEvent.setup();
    render(<SharePage />);

    await user.click(await button(/^Eu recebi um Pix de/));
    await user.click(await button("Ver grupos"));

    expect(router.push).toHaveBeenCalledExactlyOnceWith("/app/groups");
  });
});

describe("leaving the shared image", () => {
  it("forgets the image and takes its steps out of the history", async () => {
    const device = shareImage(pngFile());
    const user = userEvent.setup();
    render(<SharePage />);
    await user.click(await button(/^Eu mandei um Pix para/));
    await user.click(await button("Outra pessoa"));
    await screen.findByRole("region", { name: "Viagem" });

    await user.click(await button("Fechar"));

    await waitFor(() => expect(router.replace).toHaveBeenCalledExactlyOnceWith("/app"));
    expect(window.location.search).toBe("");
    expect(device.kept()).toBe(false);
  });

  it("forgets it even before it opens", async () => {
    const device = shareImage(pngFile());
    useAppStore.setState({ me: null });
    const user = userEvent.setup();
    render(<SharePage />);

    expect(screen.getByRole("status", { name: "Carregando" })).toBeInTheDocument();
    await user.click(await button("Fechar"));

    expect(router.replace).toHaveBeenCalledExactlyOnceWith("/app");
    await waitFor(() => expect(device.kept()).toBe(false));
  });

  it("starts over when another image takes its place", async () => {
    window.history.replaceState(null, "", "/app/share?at=1");
    shareImage(pngFile("pedido.png"));
    const user = userEvent.setup();
    render(<SharePage />);
    const first = (await screen.findByRole("img", { name: "Imagem que você compartilhou" })).getAttribute("src");
    await user.click(await button(/^Eu mandei um Pix para/));

    shareImage(pngFile("comprovante.png"));
    act(() => window.history.replaceState(null, "", "/app/share?at=2"));

    const second = await screen.findByRole("img", { name: "Imagem que você compartilhou" });
    expect(second).toHaveAttribute("src", expect.stringMatching(/^blob:/));
    expect(second).not.toHaveAttribute("src", first);
    expect(await button(/^Uma conta/)).toBeEnabled();
  });

  it("goes home when the image is no longer there", async () => {
    shareImage(null);
    render(<SharePage />);

    await waitFor(() => expect(router.replace).toHaveBeenCalledExactlyOnceWith("/app"));
    expect(screen.queryByText("A imagem não chegou")).not.toBeInTheDocument();
  });

  it("says when an image was shared and did not arrive", async () => {
    window.history.replaceState(null, "", "/app/share?lost=1");
    shareImage(null);
    const user = userEvent.setup();
    render(<SharePage />);

    expect(screen.getByRole("heading", { name: "A imagem não chegou" })).toBeInTheDocument();
    await user.click(await button("Ir pro início"));
    expect(router.replace).toHaveBeenCalledExactlyOnceWith("/app");
  });

  it("says when the file is not a picture the phone can show, and how many images came", async () => {
    window.history.replaceState(null, "", "/app/share?images=3");
    shareImage(pngFile());
    render(<SharePage />);

    expect(await screen.findByText("Você mandou 3 imagens. Só a primeira abriu.")).toBeInTheDocument();
    fireEvent.error(screen.getByRole("img", { name: "Imagem que você compartilhou" }));

    expect(await screen.findByRole("heading", { name: "Não deu pra abrir essa imagem" })).toBeInTheDocument();
  });
});
