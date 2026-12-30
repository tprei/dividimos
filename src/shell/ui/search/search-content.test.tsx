import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { SearchContent } from "./search-content";
import { useAppStore } from "@/store/app-store";
import { metadataOfSnapshot } from "@/groups/domain/group-snapshot";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { ExpenseSummary } from "@/ledger/domain/expense-record";
import type { Me } from "@/people/domain/person";

vi.mock("@/groups/application/find-person", () => ({
  findPersonByHandle: vi.fn(),
}));

import { findPersonByHandle } from "@/groups/application/find-person";

const me: Me = {
  id: "user-me",
  handle: "eu",
  name: "Eu Mesmo",
  avatarUrl: null,
  isBot: false,
  email: "me@example.com",
  onboarded: true,
  notificationPreferences: {},
};

function seedGroups(groups: GroupSnapshot[]): void {
  useAppStore.getState().applyLedgerBootstrap({
    me,
    serverTime: "2026-01-01T00:00:00Z",
    groups: groups.map((group) => metadataOfSnapshot(group)),
  });
}

function makeGroup(
  id: string,
  name: string,
  members: Array<{ id: string; name: string; handle: string }>,
): GroupSnapshot {
  return {
    group: {
      id,
      name,
      kind: "group",
      creatorId: "user-me",
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 1,
      createdAt: "2026-01-01T00:00:00Z",
    },
    dmState: "normal",
    dmCounterparty: null,
    members: members.map((m) => ({
      groupId: id,
      userId: m.id,
      status: "accepted",
      invitedBy: null,
      acceptedAt: "2026-01-01T00:00:00Z",
      user: {
        id: m.id,
        name: m.name,
        handle: m.handle,
        avatarUrl: null,
        isBot: false,
      },
    })),
    balances: [],
    guests: [],
    settlements: [],
    recentExpenses: [],
    expenseCount: 0,
    lastEventId: 0,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: "2026-01-01T00:00:00Z",
    pairwiseEdges: [],
    archivedAt: null,
    formerGuests: [],
    formerMembers: [],
    financialHistorySharedAt: null,
  };
}

function makeExpense(
  id: string,
  groupId: string,
  title: string,
  merchantName: string | null,
  totalCents: number,
): ExpenseSummary {
  return {
    id,
    groupId,
    creatorId: "user-me",
    versionNo: 1,
    status: "active",
    occurredOn: "2026-01-01",
    title,
    merchantName,
    expenseType: "single_amount",
    totalCents,
    myPaidCents: 0,
    myShareCents: 0,
    participantCount: 2,
    createdAt: "2026-01-01T00:00:00Z",
  };
}

describe("SearchContent", () => {
  beforeEach(() => {
    useAppStore.getState().reset();
    useAppStore.setState({ bootstrapStatus: "ready" });
    vi.clearAllMocks();
  });

  it("keeps recent groups reachable before typing and after clearing", () => {
    seedGroups([makeGroup("g1", "Casa", [])]);
    render(<SearchContent />);
    expect(screen.getByRole("link", { name: /Casa/ })).toHaveAttribute("href", "/app/groups/g1");
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "sem resultado" } });
    expect(screen.queryByRole("link", { name: /Casa/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Limpar busca" }));
    expect(screen.getByRole("link", { name: /Casa/ })).toHaveAttribute("href", "/app/groups/g1");
  });

  it("filters groups by name and links to /app/groups/<id>", () => {
    const group1 = makeGroup("g1", "Viagem Praia", []);
    const group2 = makeGroup("g2", "Churrasco Fim de Ano", []);
    seedGroups([group1, group2]);

    render(<SearchContent />);
    const input = screen.getByPlaceholderText("Buscar grupos, contas, pessoas...");
    fireEvent.change(input, { target: { value: "Praia" } });

    expect(screen.getByText("Grupos")).toBeInTheDocument();
    expect(screen.getByText("Viagem Praia")).toBeInTheDocument();
    expect(screen.queryByText("Churrasco Fim de Ano")).not.toBeInTheDocument();

    const link = screen.getByRole("link", { name: /Viagem Praia/i });
    expect(link).toHaveAttribute("href", "/app/groups/g1");
  });

  it("filters expenses by title and merchant name and links to /app/bill/<id>", () => {
    const group = makeGroup("g1", "Apartamento", []);
    seedGroups([group]);

    const exp1 = makeExpense("e1", "g1", "Supermercado", "Carrefour", 15000);
    const exp2 = makeExpense("e2", "g1", "Internet", "Vivo Fibra", 12000);
    useAppStore.setState({ expenses: { e1: exp1, e2: exp2 } });

    render(<SearchContent />);
    const input = screen.getByPlaceholderText("Buscar grupos, contas, pessoas...");

    fireEvent.change(input, { target: { value: "Carrefour" } });
    expect(screen.getByText("Supermercado")).toBeInTheDocument();
    expect(screen.queryByText("Internet")).not.toBeInTheDocument();

    const link = screen.getByRole("link", { name: /Supermercado/i });
    expect(link).toHaveAttribute("href", "/app/bill/e1");
  });

  it("filters members across groups excluding self and links to /app/conversations/<id>", () => {
    useAppStore.setState({ me });
    const group = makeGroup("g1", "Trabalho", [
      { id: "user-me", name: "Eu Mesmo", handle: "eu" },
      { id: "user-bob", name: "Bob Silva", handle: "bobsilva" },
      { id: "user-carol", name: "Carol Lima", handle: "carollima" },
    ]);
    seedGroups([group]);

    render(<SearchContent />);
    const input = screen.getByPlaceholderText("Buscar grupos, contas, pessoas...");

    fireEvent.change(input, { target: { value: "bob" } });
    expect(screen.getByText("Pessoas")).toBeInTheDocument();
    expect(screen.getByText("Bob Silva")).toBeInTheDocument();
    expect(screen.getByText("@bobsilva")).toBeInTheDocument();
    expect(screen.queryByText("Carol Lima")).not.toBeInTheDocument();
    expect(screen.queryByText("Eu Mesmo")).not.toBeInTheDocument();

    const link = screen.getByRole("link", { name: /Bob Silva/i });
    expect(link).toHaveAttribute("href", "/app/conversations/user-bob");
  });

  it("finds both friends with the same name when it is typed without its accent", () => {
    seedGroups([
      makeGroup("g1", "Vôlei de terça", [
        { id: "ines-1", name: "Inês Falcão", handle: "inesfalcao" },
        { id: "nando", name: "Nando Cruz", handle: "nando" },
      ]),
      makeGroup("g2", "Casa", [{ id: "ines-2", name: "Inês Falcão", handle: "ifalcao" }]),
    ]);

    render(<SearchContent />);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "ines" } });

    expect(screen.getAllByRole("link", { name: /Inês Falcão/ }).map((link) => link.getAttribute("href"))).toEqual([
      "/app/conversations/ines-1",
      "/app/conversations/ines-2",
    ]);
    expect(screen.queryByText("Nando Cruz")).not.toBeInTheDocument();
  });

  it.each([
    ["sao joao", "Sítio São João", "/app/groups/g1"],
    ["acai", "Açaí na praça", "/app/bill/e1"],
    ["farmacia", "Remédio", "/app/bill/e2"],
    ["PÃO", "Pao de queijo", "/app/bill/e3"],
  ])("finds %s whatever the accents on either side", (typed, title, href) => {
    seedGroups([makeGroup("g1", "Sítio São João", [])]);
    useAppStore.setState({
      expenses: {
        e1: makeExpense("e1", "g1", "Açaí na praça", null, 4731),
        e2: makeExpense("e2", "g1", "Remédio", "Farmácia Vida", 2289),
        e3: makeExpense("e3", "g1", "Pao de queijo", null, 1350),
      },
    });

    render(<SearchContent />);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: typed } });

    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.getByRole("link", { name: new RegExp(title) })).toHaveAttribute("href", href);
  });

  it("performs debounced exact handle lookup when query matches handle pattern", async () => {
    vi.useFakeTimers();
    useAppStore.setState({ me });
    vi.mocked(findPersonByHandle).mockResolvedValueOnce({
      id: "user-dan",
      name: "Daniel Santos",
      handle: "danielsantos",
      avatarUrl: null,
      isBot: false,
      key: null,
    });

    render(<SearchContent />);
    const input = screen.getByPlaceholderText("Buscar grupos, contas, pessoas...");

    fireEvent.change(input, { target: { value: "@danielsantos" } });
    expect(findPersonByHandle).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(500);
    });

    expect(findPersonByHandle).toHaveBeenCalledWith("danielsantos");

    vi.useRealTimers();

    await waitFor(() => {
      expect(screen.getByText("Daniel Santos")).toBeInTheDocument();
      expect(screen.getByText("@danielsantos")).toBeInTheDocument();
    });

    const link = screen.getByRole("link", { name: /Daniel Santos/i });
    expect(link).toHaveAttribute("href", "/app/conversations/user-dan");
  });

  it("says the lookup failed instead of claiming nobody matched", async () => {
    vi.useFakeTimers();
    useAppStore.setState({ me });
    vi.mocked(findPersonByHandle).mockRejectedValueOnce(new Error("offline"));

    render(<SearchContent />);
    const input = screen.getByPlaceholderText("Buscar grupos, contas, pessoas...");
    fireEvent.change(input, { target: { value: "@danielsantos" } });

    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    vi.useRealTimers();

    await waitFor(() => {
      expect(screen.getByText("Não foi possível buscar esse @handle")).toBeInTheDocument();
    });
    expect(screen.queryByText("Nada encontrado")).not.toBeInTheDocument();
  });

  it("keeps the failure tied to the query that produced it", async () => {
    vi.useFakeTimers();
    useAppStore.setState({ me });
    vi.mocked(findPersonByHandle).mockRejectedValueOnce(new Error("offline"));

    render(<SearchContent />);
    const input = screen.getByPlaceholderText("Buscar grupos, contas, pessoas...");
    fireEvent.change(input, { target: { value: "@danielsantos" } });
    await act(async () => {
      vi.advanceTimersByTime(500);
    });

    // A new query must not inherit the previous failure.
    vi.mocked(findPersonByHandle).mockResolvedValueOnce(null);
    fireEvent.change(input, { target: { value: "@outrapessoa" } });
    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    vi.useRealTimers();

    await waitFor(() => {
      expect(screen.getByText("Nada encontrado")).toBeInTheDocument();
      expect(screen.getByText(/digite o @ completo da pessoa/)).toBeInTheDocument();
    });
    expect(screen.queryByText("Não foi possível buscar esse @handle")).not.toBeInTheDocument();
  });

  it("keeps a person placeholder under local matches until the handle lookup settles", async () => {
    vi.useFakeTimers();
    useAppStore.setState({ me });
    seedGroups([makeGroup("g1", "Trabalho", [{ id: "user-bob", name: "Bob Silva", handle: "bobsilva" }])]);
    const lookup = Promise.withResolvers<null>();
    vi.mocked(findPersonByHandle).mockReturnValueOnce(lookup.promise);

    render(<SearchContent />);
    fireEvent.change(screen.getByPlaceholderText("Buscar grupos, contas, pessoas..."), {
      target: { value: "bob" },
    });
    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    vi.useRealTimers();

    expect(screen.getByText("Bob Silva")).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Buscando…" })).toBeInTheDocument();

    await act(async () => {
      lookup.resolve(null);
    });

    await waitFor(() => {
      expect(screen.queryByRole("status", { name: "Buscando…" })).not.toBeInTheDocument();
    });
  });

  it("keeps looking, instead of finding nothing, until the bills have arrived", () => {
    useAppStore.setState({ me, bootstrapStatus: "loading" });
    render(<SearchContent />);
    fireEvent.change(screen.getByPlaceholderText("Buscar grupos, contas, pessoas..."), {
      target: { value: "pizza de sexta" },
    });
    expect(screen.getByRole("status", { name: "Buscando…" })).toBeInTheDocument();
    expect(screen.queryByText("Nada encontrado")).not.toBeInTheDocument();

    act(() => {
      useAppStore.setState({ bootstrapStatus: "ready" });
    });
    expect(screen.getByText("Nada encontrado")).toBeInTheDocument();
  });

  it("clears query when clicking the clear button", () => {
    render(<SearchContent />);
    const input = screen.getByPlaceholderText("Buscar grupos, contas, pessoas...");
    fireEvent.change(input, { target: { value: "teste" } });

    const clearBtn = screen.getByRole("button", { name: "Limpar busca" });
    fireEvent.click(clearBtn);

    expect(input).toHaveValue("");
  });
});
