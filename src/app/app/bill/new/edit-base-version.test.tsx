import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "@/store/app-store";
import { expenseReadKey } from "@/store/read-keys";
import { setDraftOwner } from "@/expenses/application/draft-owner";
import { useDraftStore } from "@/expenses/application/draft-store";
import { RequestError } from "@/shared/kernel/request-error";
import { readDraftIntent } from "@/expenses/infrastructure/draft-intent-storage";
import {
  makeExpenseDetail,
  makeUserParticipant,
  userAlice,
  userBob,
} from "@/test/fixtures";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { ExpenseReadHealth, ExpenseDetail } from "@/ledger/domain/expense-record";
import type { Me } from "@/people/domain/person";
import type * as LedgerWriteIntent from "@/ledger/application/write-intent";
import NewBillPage from "./page";
import "@/expenses/ui/wizard/type-step";

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  search: new URLSearchParams("edit=exp-edit-1"),
  loadExpense: vi.fn(),
  editExpense: vi.fn(),
  createExpense: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, replace: mocks.replace }),
  useSearchParams: () => mocks.search,
}));

vi.mock("@/expenses/application/load-expenses", () => ({
  loadExpense: mocks.loadExpense,
}));

vi.mock("@/expenses/application/save-expense", () => ({
  createExpense: mocks.createExpense,
  editExpense: mocks.editExpense,
  expenseGroupId: vi.fn(async () => "group-1"),
}));

vi.mock("@/ledger/application/write-intent", async (importOriginal) => ({
  ...(await importOriginal<typeof LedgerWriteIntent>()),
  newEditIntent: ({ groupId, expenseId, expectedVersionNo, header, payload }: {
    groupId: string;
    expenseId: string;
    expectedVersionNo: number;
    header: unknown;
    payload: unknown;
  }) => ({
    kind: "edit_expense",
    groupId,
    targetId: expenseId,
    snapshot: { expectedVersionNo, header, payload },
  }),
}));

vi.mock("@/groups/application/start-direct-message", () => ({
  dmErrorMessage: (error: unknown) => String(error),
  startDirectMessage: vi.fn(),
}));
vi.mock("@/groups/application/invite-member", () => ({
  inviteMember: vi.fn(),
}));

vi.mock("@/expenses/application/create-expense-with-group", () => ({
  createExpenseWithGroup: vi.fn(),
}));

vi.mock("react-hot-toast", () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

const EDIT_ID = "exp-edit-1";

async function renameBill(user: ReturnType<typeof userEvent.setup>, from: string, to: string) {
  await user.click(await screen.findByRole("button", { name: new RegExp(`^Mudar ${from},`) }));
  const field = screen.getByRole("textbox", { name: "Nome da conta" });
  await user.clear(field);
  await user.type(field, to);
}

const startQuestion = () => screen.queryByRole("heading", { name: "O que foi e quanto deu?" });

const me: Me = {
  id: userAlice.id,
  handle: "alice",
  name: "Alice Silva",
  avatarUrl: null,
  isBot: false,
  email: "alice@example.com",
  onboarded: true,
  notificationPreferences: {},
};

function groupSnapshot(): GroupSnapshot {
  return {
    group: {
      id: "group-1",
      kind: "group",
      name: "Amigos",
      creatorId: userAlice.id,
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 1,
      createdAt: "2026-01-01T00:00:00Z",
    },
    dmState: "normal",
    dmCounterparty: null,
    members: [
      {
        groupId: "group-1",
        userId: userAlice.id,
        status: "accepted",
        invitedBy: null,
        acceptedAt: null,
        user: {
          id: userAlice.id,
          handle: "alice",
          name: "Alice Silva",
          avatarUrl: null,
          isBot: false,
        },
      },
      {
        groupId: "group-1",
        userId: userBob.id,
        status: "accepted",
        invitedBy: userAlice.id,
        acceptedAt: "2026-01-01T00:00:00Z",
        user: {
          id: userBob.id,
          handle: "bob",
          name: "Bob Santos",
          avatarUrl: null,
          isBot: false,
        },
      },
    ],
    balances: [],
    guests: [],
    settlements: [],
    recentExpenses: [],
    lastEventId: 0,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: "2026-01-01T00:00:00Z",
    expenseCount: 0,
    pairwiseEdges: [],
    archivedAt: null,
    formerGuests: [],
    formerMembers: [],
    financialHistorySharedAt: null,
  };
}

function readHealth(lastRecordedVersionNo: number): ExpenseReadHealth {
  return {
    invalidLatest: false,
    unsupported: false,
    contentInconsistent: false,
    chainValid: true,
    lastRecordedVersionNo,
  };
}

function editDetail(
  versionNo: number,
  totalCents: number,
  title: string,
  authorId: string,
  lastRecordedVersionNo = versionNo,
): ExpenseDetail {
  const half = totalCents / 2;
  return makeExpenseDetail({
    expense: {
      id: EDIT_ID,
      groupId: "group-1",
      creatorId: userAlice.id,
      currentVersionNo: versionNo,
      lastRecordedVersionNo,
      occurredOn: "2026-09-01",
    },
    current: {
      expenseId: EDIT_ID,
      versionNo,
      authorId,
      title,
      expenseType: "single_amount",
      totalCents,
      serviceFeeBasisPoints: 0,
      fixedFeeCents: 0,
      occurredOn: "2026-09-01",
      payload: {
        items: [],
        itemAssignments: [],
        participants: [
          { kind: "user", userId: userAlice.id },
          { kind: "user", userId: userBob.id },
        ],
        shares: [half, half],
        payers: [{ participantIndex: 0, amountCents: totalCents }],
      },
    },
    participants: [
      makeUserParticipant(0, half, totalCents, {
        id: userAlice.id,
        handle: "alice",
        name: "Alice Silva",
        avatarUrl: null,
        isBot: false,
      }),
      makeUserParticipant(1, half, 0, {
        id: userBob.id,
        handle: "bob",
        name: "Bob Santos",
        avatarUrl: null,
        isBot: false,
      }),
    ],
  });
}

describe("edit base version", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.search = new URLSearchParams("edit=exp-edit-1");
    localStorage.clear();
    useDraftStore.getState().reset();
    useAppStore.setState({
      me,
      groups: { "group-1": groupSnapshot() },
      groupOrder: ["group-1"],
      expenseDetails: {},
      expenseHealth: {},
      reads: {},
      bootstrapStatus: "ready",
    });
  });

  it("opens the bill, not a new one, when the retry of a failed read works", async () => {
    mocks.loadExpense.mockImplementationOnce(async () => {
      useAppStore.setState({ reads: { [expenseReadKey(EDIT_ID)]: { status: "error", code: "network" } } });
      throw new Error("offline");
    });
    render(<NewBillPage />);
    const retry = await screen.findByRole("button", { name: "Tentar novamente" });

    mocks.loadExpense.mockImplementationOnce(async () => {
      useAppStore.setState({
        expenseDetails: { [EDIT_ID]: editDetail(3, 6000, "Almoço de Trabalho", userAlice.id) },
        expenseHealth: { [EDIT_ID]: readHealth(3) },
        reads: { [expenseReadKey(EDIT_ID)]: { status: "ready" } },
      });
    });
    await userEvent.setup().click(retry);

    expect(await screen.findByRole("button", { name: /^Mudar Almoço de Trabalho,/ })).toBeInTheDocument();
    expect(startQuestion()).not.toBeInTheDocument();
  });

  it("shows the edit skeleton, not the first question, while the edit expense is read", async () => {
    mocks.loadExpense.mockImplementationOnce(() => {
      useAppStore.setState({ reads: { [expenseReadKey(EDIT_ID)]: { status: "loading" } } });
      return new Promise<void>(() => {});
    });

    render(<NewBillPage />);

    expect(await screen.findByRole("status", { name: "Carregando conta" })).toBeInTheDocument();
    expect(startQuestion()).not.toBeInTheDocument();
  });

  async function leaveEditAndOpen(query: string) {
    setDraftOwner(me.id);
    useAppStore.setState({
      expenseDetails: { [EDIT_ID]: editDetail(3, 6000, "Almoço de Trabalho", userAlice.id) },
      expenseHealth: { [EDIT_ID]: readHealth(3) },
    });
    const edit = render(<NewBillPage />);
    await screen.findByRole("button", { name: /^Mudar Almoço de Trabalho,/ });
    edit.unmount();
    mocks.search = new URLSearchParams(query);
    render(<NewBillPage />);
  }

  const discardQuestion = () =>
    screen.findByRole("heading", { name: "Descartar a edição de «Almoço de Trabalho»?" });

  async function typeNewBillAndFinish(user: ReturnType<typeof userEvent.setup>) {
    await user.type(await screen.findByRole("textbox", { name: "Nome da conta" }), "Água de coco");
    await user.type(screen.getByRole("textbox", { name: "Valor total" }), "20");
    await user.click(screen.getByRole("button", { name: "OK" }));
  }

  it("asks about the edit, not a new draft, when the banner discards an edit left open", async () => {
    await leaveEditAndOpen("");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Descartar" }));
    await discardQuestion();
    await user.click(screen.getByRole("button", { name: "Descartar rascunho" }));

    await waitFor(() => expect(useDraftStore.getState().expense).toBeNull());
    expect(readDraftIntent()).toBeNull();
  });

  it("starts an empty bill after an edit left open, once the edit is discarded", async () => {
    await leaveEditAndOpen("groupId=group-1");
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Por item" }));
    await discardQuestion();
    await user.click(screen.getByRole("button", { name: "Descartar rascunho" }));

    await waitFor(() => expect(useDraftStore.getState().expense).toMatchObject({ title: "", expenseType: "itemized" }));
    expect(useDraftStore.getState()).toMatchObject({ totalAmountInput: 0, payers: [], billSplits: [] });
    expect(useDraftStore.getState().expense?.id).not.toBe(EDIT_ID);
    expect(readDraftIntent()?.kind).toBe("create");
  });

  it("saves what was typed as a new bill after the edit is discarded", async () => {
    await leaveEditAndOpen("groupId=group-1");
    const user = userEvent.setup();

    await typeNewBillAndFinish(user);
    await discardQuestion();
    await user.click(screen.getByRole("button", { name: "Descartar rascunho" }));

    expect(await screen.findByRole("heading", { name: "Nova conta" })).toBeInTheDocument();
    expect(useDraftStore.getState()).toMatchObject({ totalAmountInput: 2000 });
    expect(useDraftStore.getState().expense).toMatchObject({ title: "Água de coco" });
    expect(useDraftStore.getState().expense?.id).not.toBe(EDIT_ID);
    expect(readDraftIntent()?.kind).toBe("create");
  });

  it("keeps an edit left open as an edit when the new bill is called off", async () => {
    await leaveEditAndOpen("groupId=group-1");
    const user = userEvent.setup();

    await typeNewBillAndFinish(user);
    await discardQuestion();
    await user.click(screen.getByRole("button", { name: "Manter rascunho" }));
    await user.click(await screen.findByRole("button", { name: "Continuar" }));

    expect(await screen.findByRole("button", { name: /^Mudar Almoço de Trabalho,/ })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Editar conta" })).toBeInTheDocument();
    expect(readDraftIntent()).toMatchObject({ kind: "edit", expenseId: EDIT_ID, expectedVersionNo: 3 });
  });

  it.each([
    ["a chat message", "groupId=group-1&title=Pizza&amount=4000"],
    ["a direct charge", `dm=${userBob.id}&groupId=group-1&type=single_amount`],
  ])("asks before a link from %s replaces the edit left open", async (_from, query) => {
    await leaveEditAndOpen(query);
    const user = userEvent.setup();

    await discardQuestion();
    expect(useDraftStore.getState().expense?.id).toBe(EDIT_ID);
    await user.click(screen.getByRole("button", { name: "Descartar rascunho" }));

    await waitFor(() => expect(useDraftStore.getState().expense?.id).not.toBe(EDIT_ID));
    expect(useDraftStore.getState().expense?.groupId).toBe("group-1");
    expect(screen.getByRole("heading", { name: "Nova conta" })).toBeInTheDocument();
  });

  it("submits the version the wizard loaded, not a later one, until the conflict is accepted", async () => {
    const loadedDetail = editDetail(3, 6000, "Almoço de Trabalho", userAlice.id);
    mocks.loadExpense.mockImplementationOnce(async () => {
      useAppStore.setState({
        expenseDetails: { [EDIT_ID]: loadedDetail },
        expenseHealth: { [EDIT_ID]: readHealth(3) },
      });
    });
    const arrivedDetail = editDetail(
      6,
      7000,
      "Almoço de Trabalho atualizado",
      userBob.id,
    );
    mocks.loadExpense.mockImplementationOnce(async () => {
      useAppStore.setState({
        expenseDetails: { [EDIT_ID]: arrivedDetail },
        expenseHealth: { [EDIT_ID]: readHealth(6) },
      });
    });
    mocks.editExpense.mockRejectedValueOnce(new RequestError("stale_version"));
    mocks.editExpense.mockResolvedValueOnce({
      groupId: "group-1",
      ledgerVersion: 7,
      eventId: 50,
      expenseId: EDIT_ID,
    });

    render(<NewBillPage />);

    const user = userEvent.setup();
    await renameBill(user, "Almoço de Trabalho", "Almoço no mercado");
    expect(readDraftIntent()).toMatchObject({
      kind: "edit",
      expenseId: EDIT_ID,
      expectedVersionNo: 3,
    });

    act(() => {
      useAppStore.setState({
        expenseHealth: { [EDIT_ID]: readHealth(6) },
      });
    });

    await user.click(screen.getByRole("button", { name: "Salvar alterações" }));

    await waitFor(() => expect(mocks.editExpense).toHaveBeenCalledOnce());
    const [[firstCall]] = mocks.editExpense.mock.calls;
    expect(firstCall).toMatchObject({
      targetId: EDIT_ID,
      snapshot: { expectedVersionNo: 3 },
    });

    expect(
      await screen.findByText("Bob Santos alterou esta conta enquanto você editava"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Salvar alterações" })).toBeDisabled();

    act(() => {
      useAppStore.setState({
        expenseHealth: { [EDIT_ID]: readHealth(7) },
      });
    });

    await user.click(screen.getByRole("button", { name: "Carregar versão mais recente" }));

    expect(await screen.findByRole("button", { name: /^Mudar Almoço de Trabalho atualizado,/ })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Salvar alterações" }));

    await waitFor(() => expect(mocks.editExpense).toHaveBeenCalledTimes(2));
    const [, [secondCall]] = mocks.editExpense.mock.calls;
    expect(secondCall).toMatchObject({
      targetId: EDIT_ID,
      snapshot: { expectedVersionNo: 6 },
    });
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith(`/app/bill/${EDIT_ID}`));
    expect(readDraftIntent()).toBeNull();
  });

  it("accepts the conflict at the recorded head when the newest version is invalid", async () => {
    const loadedDetail = editDetail(3, 6000, "Almoço de Trabalho", userAlice.id);
    mocks.loadExpense.mockImplementationOnce(async () => {
      useAppStore.setState({
        expenseDetails: { [EDIT_ID]: loadedDetail },
        expenseHealth: { [EDIT_ID]: readHealth(3) },
      });
    });
    const arrivedDetail = editDetail(6, 7000, "Almoço de Trabalho atualizado", userBob.id, 7);
    mocks.loadExpense.mockImplementationOnce(async () => {
      useAppStore.setState({
        expenseDetails: { [EDIT_ID]: arrivedDetail },
        expenseHealth: { [EDIT_ID]: readHealth(7) },
      });
    });
    mocks.editExpense.mockRejectedValueOnce(new RequestError("stale_version"));
    mocks.editExpense.mockResolvedValueOnce({
      groupId: "group-1",
      ledgerVersion: 7,
      eventId: 50,
      expenseId: EDIT_ID,
    });

    render(<NewBillPage />);

    const user = userEvent.setup();
    await renameBill(user, "Almoço de Trabalho", "Almoço no mercado");

    act(() => {
      useAppStore.setState({
        expenseHealth: { [EDIT_ID]: readHealth(6) },
      });
    });

    await user.click(screen.getByRole("button", { name: "Salvar alterações" }));

    expect(
      await screen.findByText("Bob Santos alterou esta conta enquanto você editava"),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Carregar versão mais recente" }));

    expect(await screen.findByRole("button", { name: /^Mudar Almoço de Trabalho atualizado,/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Salvar alterações" }));

    await waitFor(() => expect(mocks.editExpense).toHaveBeenCalledTimes(2));
    const [, [secondCall]] = mocks.editExpense.mock.calls;
    expect(secondCall).toMatchObject({
      targetId: EDIT_ID,
      snapshot: { expectedVersionNo: 7 },
    });
  });

  it("reports a failed conflict load when the refreshed detail lags its recorded health", async () => {
    const loadedDetail = editDetail(3, 6000, "Almoço de Trabalho", userAlice.id);
    mocks.loadExpense.mockImplementationOnce(async () => {
      useAppStore.setState({
        expenseDetails: { [EDIT_ID]: loadedDetail },
        expenseHealth: { [EDIT_ID]: readHealth(3) },
      });
    });
    const laggingDetail = editDetail(6, 7000, "Almoço de Trabalho atualizado", userBob.id, 6);
    mocks.loadExpense.mockImplementationOnce(async () => {
      useAppStore.setState({
        expenseDetails: { [EDIT_ID]: laggingDetail },
        expenseHealth: { [EDIT_ID]: readHealth(7) },
      });
    });
    mocks.editExpense.mockRejectedValueOnce(new RequestError("stale_version"));

    render(<NewBillPage />);

    const user = userEvent.setup();
    await renameBill(user, "Almoço de Trabalho", "Almoço no mercado");
    await user.click(screen.getByRole("button", { name: "Salvar alterações" }));

    expect(await screen.findByText("Não deu pra carregar a versão mais recente.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Carregar versão mais recente" })).not.toBeInTheDocument();
  });

  it("does not offer a conflict recorded for another expense as the latest version", async () => {
    const loadedDetail = editDetail(3, 6000, "Almoço de Trabalho", userAlice.id);
    mocks.loadExpense.mockImplementationOnce(async () => {
      useAppStore.setState({
        expenseDetails: { [EDIT_ID]: loadedDetail },
        expenseHealth: { [EDIT_ID]: readHealth(3) },
      });
    });
    const arrivedDetail = editDetail(6, 7000, "Almoço de Trabalho atualizado", userBob.id, 7);
    mocks.loadExpense.mockImplementationOnce(async () => {
      useAppStore.setState({
        expenseDetails: { [EDIT_ID]: arrivedDetail },
        expenseHealth: { [EDIT_ID]: readHealth(7) },
      });
    });
    mocks.editExpense.mockRejectedValueOnce(new RequestError("stale_version"));

    const { rerender } = render(<NewBillPage />);

    const user = userEvent.setup();
    await renameBill(user, "Almoço de Trabalho", "Almoço no mercado");

    act(() => {
      useAppStore.setState({
        expenseHealth: { [EDIT_ID]: readHealth(6) },
      });
    });

    await user.click(screen.getByRole("button", { name: "Salvar alterações" }));

    expect(
      await screen.findByText("Bob Santos alterou esta conta enquanto você editava"),
    ).toBeInTheDocument();

    const otherId = "exp-edit-2";
    const otherDetail = {
      ...arrivedDetail,
      expense: { ...arrivedDetail.expense, id: otherId },
      current: { ...arrivedDetail.current, expenseId: otherId },
    };
    mocks.search = new URLSearchParams(`edit=${otherId}`);
    act(() => {
      useAppStore.setState({
        expenseDetails: { [EDIT_ID]: arrivedDetail, [otherId]: otherDetail },
        expenseHealth: { [EDIT_ID]: readHealth(7), [otherId]: readHealth(7) },
      });
    });
    rerender(<NewBillPage />);

    expect(screen.queryByText("Esta conta mudou enquanto você editava")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Carregando…" })).not.toBeInTheDocument();
  });

  it("discards a conflict refresh that finishes after the editor changed", async () => {
    const loadedDetail = editDetail(3, 6000, "Almoço de Trabalho", userAlice.id);
    mocks.loadExpense.mockImplementationOnce(async () => {
      useAppStore.setState({
        expenseDetails: { [EDIT_ID]: loadedDetail },
        expenseHealth: { [EDIT_ID]: readHealth(3) },
      });
    });
    const arrivedDetail = editDetail(6, 7000, "Almoço de Trabalho atualizado", userBob.id, 7);
    let finishArrivedRefresh: () => void = () => undefined;
    mocks.loadExpense.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishArrivedRefresh = () => {
            useAppStore.setState((state) => ({
              expenseDetails: { ...state.expenseDetails, [EDIT_ID]: arrivedDetail },
              expenseHealth: { ...state.expenseHealth, [EDIT_ID]: readHealth(7) },
            }));
            resolve();
          };
        }),
    );
    mocks.editExpense.mockRejectedValueOnce(new RequestError("stale_version"));

    const { rerender } = render(<NewBillPage />);

    const user = userEvent.setup();
    await renameBill(user, "Almoço de Trabalho", "Almoço no mercado");

    act(() => {
      useAppStore.setState({
        expenseHealth: { [EDIT_ID]: readHealth(6) },
      });
    });

    await user.click(screen.getByRole("button", { name: "Salvar alterações" }));

    expect(await screen.findByRole("button", { name: "Carregando…" })).toBeDisabled();

    const otherId = "exp-edit-2";
    const otherDetail = {
      ...arrivedDetail,
      expense: { ...arrivedDetail.expense, id: otherId },
      current: { ...arrivedDetail.current, expenseId: otherId },
    };
    mocks.search = new URLSearchParams(`edit=${otherId}`);
    act(() => {
      useAppStore.setState((state) => ({
        expenseDetails: { ...state.expenseDetails, [otherId]: otherDetail },
        expenseHealth: { ...state.expenseHealth, [otherId]: readHealth(7) },
      }));
    });
    rerender(<NewBillPage />);

    await act(async () => {
      finishArrivedRefresh();
    });
    expect(screen.queryByText(/enquanto você editava/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Carregando…" })).not.toBeInTheDocument();

    mocks.search = new URLSearchParams(`edit=${EDIT_ID}`);
    rerender(<NewBillPage />);

    expect(screen.queryByText(/enquanto você editava/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Carregando…" })).not.toBeInTheDocument();
  });
});
