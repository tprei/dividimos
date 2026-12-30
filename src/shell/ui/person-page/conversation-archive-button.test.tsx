import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import toast from "react-hot-toast";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { archiveGroup, unarchiveGroup } from "@/groups/application/archive-group";
import type { GroupSnapshot } from "@/groups/domain/group";
import { ConversationArchiveButton } from "./conversation-archive-button";

vi.mock("@/groups/application/archive-group", () => ({ archiveGroup: vi.fn(), unarchiveGroup: vi.fn() }));
vi.mock("react-hot-toast", () => ({
  default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));
vi.mock("@/shared/device/haptics", () => ({
  haptics: { tap: vi.fn(), success: vi.fn(), error: vi.fn() },
}));

const ME = "user-1";
const onDone = vi.fn();

function conversation(overrides: { netCents?: number; archivedAt?: string } = {}): GroupSnapshot {
  const accepted = (userId: string) => ({
    groupId: "dm1",
    userId,
    status: "accepted" as const,
    invitedBy: null,
    acceptedAt: "2026-01-02T00:00:00Z",
    user: { id: userId, handle: userId, name: userId, avatarUrl: null, isBot: false },
  });
  const netCents = overrides.netCents ?? 0;
  return {
    group: {
      id: "dm1",
      kind: "dm",
      name: "",
      creatorId: ME,
      dmUserA: ME,
      dmUserB: "user-2",
      ledgerVersion: 1,
      createdAt: "2026-01-01T00:00:00Z",
    },
    dmState: "normal",
    dmCounterparty: null,
    members: [accepted(ME), accepted("user-2")],
    balances:
      netCents === 0
        ? []
        : [
            { kind: "user", participantId: ME, netCents },
            { kind: "user", participantId: "user-2", netCents: -netCents },
          ],
    guests: [],
    settlements: [],
    recentExpenses: [],
    expenseCount: 0,
    lastEventId: 0,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: "2026-01-02T00:00:00Z",
    pairwiseEdges: [],
    archivedAt: overrides.archivedAt ?? null,
    financialHistorySharedAt: null,
    formerGuests: [],
    formerMembers: [],
  };
}

beforeEach(() => vi.clearAllMocks());

describe("ConversationArchiveButton", () => {
  it("archives a settled conversation", async () => {
    render(<ConversationArchiveButton snapshot={conversation()} meId={ME} onDone={onDone} />);
    await userEvent.click(screen.getByRole("button", { name: "Arquivar conversa" }));
    expect(archiveGroup).toHaveBeenCalledExactlyOnceWith("dm1");
    expect(toast.success).toHaveBeenCalledWith("Conversa arquivada");
    expect(onDone).toHaveBeenCalledOnce();
  });

  it("says it is archiving until the server answers", async () => {
    vi.mocked(archiveGroup).mockReturnValueOnce(new Promise<void>(() => {}));
    render(<ConversationArchiveButton snapshot={conversation()} meId={ME} onDone={onDone} />);
    await userEvent.click(screen.getByRole("button", { name: "Arquivar conversa" }));
    expect(screen.getByRole("button")).toHaveTextContent("Arquivando…");
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("brings an archived conversation back", async () => {
    render(
      <ConversationArchiveButton
        snapshot={conversation({ archivedAt: "2026-02-01T00:00:00Z" })}
        meId={ME}
        onDone={onDone}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Desarquivar conversa" }));
    expect(unarchiveGroup).toHaveBeenCalledExactlyOnceWith("dm1");
  });

  it("asks to settle first while money is open", async () => {
    render(<ConversationArchiveButton snapshot={conversation({ netCents: -2500 })} meId={ME} onDone={onDone} />);
    await userEvent.click(screen.getByRole("button", { name: "Arquivar conversa" }));
    expect(archiveGroup).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith("Acerte as contas antes de arquivar.");
  });

  it("shows why archiving failed and lets the person try again", async () => {
    vi.mocked(archiveGroup).mockRejectedValueOnce(new Error("offline"));
    render(<ConversationArchiveButton snapshot={conversation()} meId={ME} onDone={onDone} />);
    await userEvent.click(screen.getByRole("button", { name: "Arquivar conversa" }));
    expect(toast.error).toHaveBeenCalledOnce();
    expect(onDone).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Arquivar conversa" })).toBeEnabled();
  });
});
