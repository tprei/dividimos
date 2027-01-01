import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import toast from "react-hot-toast";
import { describe, expect, it, vi } from "vitest";
import { archiveGroup, unarchiveGroup } from "@/groups/application/archive-group";
import type { GroupSnapshot } from "@/groups/domain/group";
import { ConversationArchiveButton } from "./conversation-archive-button";
import { person, membership, balance, snapshot } from "@/test/store-fixtures";

vi.mock("@/groups/application/archive-group", () => ({ archiveGroup: vi.fn(), unarchiveGroup: vi.fn() }));
vi.mock("react-hot-toast");

const ME = "user-1";
const onDone = vi.fn();

function conversation(overrides: { netCents?: number; archivedAt?: string } = {}): GroupSnapshot {
  const accepted = (userId: string) => membership("dm1", person({ id: userId, handle: userId, name: userId }));
  const netCents = overrides.netCents ?? 0;
  return snapshot("dm1", {
    group: { kind: "dm", name: "", creatorId: ME, dmUserA: ME, dmUserB: "user-2" },
    members: [accepted(ME), accepted("user-2")],
    balances: netCents === 0 ? [] : [balance(ME, netCents), balance("user-2", -netCents)],
    archivedAt: overrides.archivedAt ?? null,
  });
}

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
