import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { SettlementDetailPopover } from "./settlement-detail-popover";
import { refreshSettlement } from "@/lib/sync/ledger-settlement-read";
import * as UserAvatarModule from "@/components/shared/user-avatar";
import { useAppStore } from "@/stores/app-store";
import { settlementReadKey } from "@/store/read-keys";
import { type ResourceReadState } from "@/shared/kernel/read-state";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { Settlement } from "@/ledger/domain/settlement-record";

vi.mock("@/lib/sync/ledger-settlement-read", () => ({
  refreshSettlement: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/components/shared/user-avatar", async (importOriginal) => {
  const actual = await importOriginal<typeof UserAvatarModule>();
  return { ...actual, UserAvatar: vi.fn(actual.UserAvatar) };
});

const viewerId = "user-c";
const payerId = "user-bob";
const recipientId = "user-alice";

function settlement(overrides: Partial<Settlement> = {}): Settlement {
  return {
    id: "set-1",
    operationId: "op-1",
    groupId: "g1",
    fromKind: "user",
    fromId: payerId,
    toUserId: recipientId,
    amountCents: 3000,
    status: "confirmed",
    createdBy: payerId,
    createdAt: "2026-09-06T12:00:00.000Z",
    confirmedAt: "2026-09-06T12:00:00.000Z",
    voidedAt: null,
    voidedBy: null,
    ...overrides,
  };
}

function groupSnapshot(): GroupSnapshot {
  const users = [
    [payerId, "bob", "Bob Silva"],
    [recipientId, "alice", "Alice Souza"],
    [viewerId, "carol", "Carol Dias"],
  ] as const;
  return {
    group: {
      id: "g1",
      kind: "group",
      name: "Viagem",
      creatorId: payerId,
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 7,
      createdAt: "2026-01-01T00:00:00Z",
    },
    dmState: "normal",
    dmCounterparty: null,
    members: users.map(([id, handle, name]) => ({
      groupId: "g1",
      userId: id,
      status: "accepted" as const,
      invitedBy: null,
      acceptedAt: "2026-01-02T00:00:00.000Z",
      user: { id, handle, name, avatarUrl: null, isBot: false },
    })),
    balances: [],
    guests: [],
    settlements: [],
    recentExpenses: [],
    expenseCount: 0,
    lastEventId: 7,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: "2026-01-01T00:00:00.000Z",
    pairwiseEdges: [],
    archivedAt: null,
    formerMembers: [],
    formerGuests: [],
    financialHistorySharedAt: null,
  };
}

function seedStore(options: { settlement?: Settlement | null; read?: ResourceReadState } = {}) {
  const id = options.settlement?.id ?? "set-1";
  useAppStore.setState({
    hydrated: true,
    groups: { g1: groupSnapshot() },
    settlementDetails: options.settlement ? { [options.settlement.id]: options.settlement } : {},
    reads: options.read === undefined ? {} : { [settlementReadKey(id)]: options.read },
  });
}

function renderPopover(onOpenChange: (open: boolean) => void = () => {}) {
  return render(
    <SettlementDetailPopover
      settlementId="set-1"
      groupId="g1"
      open
      anchor={null}
      onOpenChange={onOpenChange}
    />,
  );
}

describe("SettlementDetailPopover", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.getState().reset();
  });

  it("shows payer, recipient, amount and status to a third member", () => {
    seedStore({ settlement: settlement() });
    renderPopover();

    expect(screen.getByTestId("settlement-detail-payer")).toHaveTextContent("Bob Silva");
    expect(screen.getByTestId("settlement-detail-recipient")).toHaveTextContent("Alice Souza");
    expect(screen.getByTestId("settlement-detail-amount")).toHaveTextContent("R$ 30,00");
    expect(screen.getByTestId("settlement-detail-status")).toHaveTextContent("Confirmado");
    expect(screen.queryByRole("button", { name: /Desfazer/i })).not.toBeInTheDocument();
  });

  it("closes the detail with Escape", () => {
    seedStore({ settlement: settlement() });
    const onOpenChange = vi.fn();
    renderPopover(onOpenChange);

    fireEvent.keyDown(document.body, { key: "Escape", code: "Escape" });
    expect(onOpenChange).toHaveBeenCalledWith(false, expect.anything());
  });

  it("shows Desfazendo… on the undo button while the payment is being undone", () => {
    seedStore({ settlement: settlement() });
    render(
      <SettlementDetailPopover
        settlementId="set-1"
        groupId="g1"
        open
        anchor={null}
        onOpenChange={() => {}}
        onUndo={vi.fn()}
        busy
      />,
    );

    expect(screen.getByRole("button", { name: "Desfazendo…" })).toBeDisabled();
  });

  it("keeps cached detail visible and retries a failed refresh", () => {
    seedStore({ settlement: settlement(), read: { status: "error", code: "network" } });
    renderPopover();

    expect(screen.getByTestId("settlement-detail-stale")).toBeInTheDocument();
    expect(screen.getByTestId("settlement-detail-amount")).toHaveTextContent("R$ 30,00");
    fireEvent.click(screen.getByTestId("settlement-detail-retry"));
    expect(refreshSettlement).toHaveBeenCalledTimes(1);
    expect(refreshSettlement).toHaveBeenLastCalledWith("set-1", "g1");
  });

  it("shows a retry instead of inventing a payment after the first failure", () => {
    seedStore({ settlement: null, read: { status: "error", code: "network" } });
    renderPopover();

    expect(screen.getByTestId("settlement-detail-error")).toBeInTheDocument();
    expect(screen.queryByTestId("settlement-detail-amount")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("settlement-detail-retry"));
    expect(refreshSettlement).toHaveBeenCalledTimes(1);
    expect(refreshSettlement).toHaveBeenLastCalledWith("set-1", "g1");
  });

  it("distinguishes a missing payment from a lost group membership", () => {
    seedStore({ settlement: null, read: { status: "error", code: "settlement_not_found" } });
    renderPopover();
    expect(screen.getByTestId("settlement-detail-unavailable")).toHaveTextContent(
      "Pagamento não encontrado",
    );

    seedStore({ settlement: null, read: { status: "error", code: "not_a_member" } });
    renderPopover();
    expect(screen.getAllByTestId("settlement-detail-unavailable").at(-1)).toHaveTextContent(
      "Pagamento indisponível",
    );
  });

  it("shows a guest payer's label from guests", () => {
    seedStore({ settlement: settlement({ fromKind: "guest", fromId: "guest-ana" }) });
    useAppStore.setState({
      groups: {
        g1: {
          ...groupSnapshot(),
          guests: [{ id: "guest-ana", displayName: "Ana Convidada", expenseId: "exp-1" }],
        },
      },
    });

    renderPopover();

    expect(screen.getByTestId("settlement-detail-payer")).toHaveTextContent("Ana Convidada");
  });

  it("shows a claimed or tombstoned guest payer's label from formerGuests", () => {
    seedStore({ settlement: settlement({ fromKind: "guest", fromId: "guest-caio" }) });
    useAppStore.setState({
      groups: {
        g1: {
          ...groupSnapshot(),
          formerGuests: [{ id: "guest-caio", displayName: "Caio Antigo", expenseId: "exp-2" }],
        },
      },
    });

    renderPopover();

    expect(screen.getByTestId("settlement-detail-payer")).toHaveTextContent("Caio Antigo");
  });

  it("gives a guest payer's avatar no user id", () => {
    seedStore({ settlement: settlement({ fromKind: "guest", fromId: "guest-ana" }) });
    useAppStore.setState({
      groups: {
        g1: {
          ...groupSnapshot(),
          guests: [{ id: "guest-ana", displayName: "Ana Convidada", expenseId: "exp-1" }],
        },
      },
    });

    renderPopover();

    const avatarProps = vi.mocked(UserAvatarModule.UserAvatar).mock.calls.map(([props]) => props);
    const payerAvatar = avatarProps.find((props) => props.name === "Ana Convidada");
    expect(payerAvatar).toBeDefined();
    expect(payerAvatar?.id).toBeUndefined();
    expect(avatarProps).toContainEqual(expect.objectContaining({ id: recipientId }));
  });
});
