import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { GroupAvatar } from "@/groups/domain/group";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { GroupAvatarEditor } from "./group-avatar-editor";

const mocks = vi.hoisted(() => ({
  changeGroupPhoto: vi.fn(),
  renameGroup: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("@/groups/application/change-group-photo", () => ({ changeGroupPhoto: mocks.changeGroupPhoto }));
vi.mock("@/groups/application/rename-group", () => ({ renameGroup: mocks.renameGroup }));
vi.mock("react-hot-toast", () => ({ default: { error: mocks.toastError } }));

const groupId = "group-1";

function seedGroup(name: string, avatar: GroupAvatar = { kind: "initials" }) {
  useAppStore.setState({
    groups: {
      [groupId]: {
        group: {
          id: groupId,
          kind: "group",
          name,
          creatorId: "alice",
          dmUserA: null,
          dmUserB: null,
          ledgerVersion: 1,
          createdAt: "2026-01-01T00:00:00Z",
        },
        dmState: "normal",
        dmCounterparty: null,
        members: [],
        balances: [],
        guests: [],
        settlements: [],
        recentExpenses: [],
        lastEventId: 0,
        unreadCount: 0,
        lastMessage: null,
        lastActivityAt: null,
        expenseCount: 0,
        pairwiseEdges: [],
        archivedAt: null,
        formerGuests: [],
        formerMembers: [],
        financialHistorySharedAt: null,
        overview: { avatar, spending: null },
      },
    },
  });
}

function Harness() {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Abrir
      </button>
      <GroupAvatarEditor groupId={groupId} open={open} onOpenChange={setOpen} />
    </>
  );
}

function renderEditor() {
  render(<Harness />);
  return userEvent.setup();
}

const nameField = () => screen.getByRole("textbox", { name: "Nome" });

beforeEach(() => {
  useAppStore.getState().reset();
  vi.clearAllMocks();
  seedGroup("Viagem");
  mocks.changeGroupPhoto.mockResolvedValue(undefined);
  mocks.renameGroup.mockImplementation(async (_id: string, name: string) => seedGroup(name));
});

describe("GroupAvatarEditor", () => {
  it("saves a picture as soon as it is chosen", async () => {
    const landing = Promise.withResolvers<void>();
    mocks.changeGroupPhoto.mockReturnValueOnce(landing.promise);
    const user = renderEditor();

    await user.click(screen.getByRole("radio", { name: "Casa" }));
    expect(mocks.changeGroupPhoto).toHaveBeenCalledExactlyOnceWith(groupId, { kind: "emoji", emoji: "🏠" });
    expect(screen.getByRole("radio", { name: "Casa" })).toBeChecked();
    expect(screen.getByText("Salvando…")).toBeInTheDocument();

    landing.resolve();
    expect(await screen.findByText("Salvo")).toBeInTheDocument();
  });

  it("goes back to initials", async () => {
    seedGroup("Viagem", { kind: "emoji", emoji: "🎉" });
    const user = renderEditor();
    await user.click(screen.getByRole("button", { name: "Usar iniciais" }));
    expect(mocks.changeGroupPhoto).toHaveBeenCalledExactlyOnceWith(groupId, { kind: "initials" });
  });

  it("keeps the chosen picture and tries again when saving fails", async () => {
    mocks.changeGroupPhoto.mockRejectedValueOnce(new RequestError("network"));
    const user = renderEditor();

    await user.click(screen.getByRole("radio", { name: "Gato" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Gato" })).toBeChecked();

    await user.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(mocks.changeGroupPhoto).toHaveBeenCalledTimes(2);
    expect(await screen.findByText("Salvo")).toBeInTheDocument();
  });

  it("sends the name only when the person leaves the field", async () => {
    const user = renderEditor();
    await user.clear(nameField());
    await user.type(nameField(), "  Paraty ");
    expect(mocks.renameGroup).not.toHaveBeenCalled();

    await user.tab();
    expect(mocks.renameGroup).toHaveBeenCalledExactlyOnceWith(groupId, "Paraty");
    await waitFor(() => expect(nameField()).toHaveValue("Paraty"));
  });

  it("sends the newest name typed while an earlier save is still running, even the original one", async () => {
    const first = Promise.withResolvers<void>();
    mocks.renameGroup.mockImplementationOnce(async (_id: string, name: string) => {
      await first.promise;
      seedGroup(name);
    });
    const user = renderEditor();

    await user.clear(nameField());
    await user.type(nameField(), "Praia{Enter}");
    await user.clear(nameField());
    await user.type(nameField(), "Viagem{Enter}");
    first.resolve();

    await waitFor(() =>
      expect(mocks.renameGroup.mock.calls).toEqual([
        [groupId, "Praia"],
        [groupId, "Viagem"],
      ]),
    );
    await waitFor(() => expect(nameField()).toHaveValue("Viagem"));
  });

  it("keeps the last name when the group is left and renamed again before the first save lands", async () => {
    const picture = Promise.withResolvers<void>();
    mocks.changeGroupPhoto.mockReturnValueOnce(picture.promise);
    const left = render(<Harness />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("radio", { name: "Praia" }));
    await user.clear(nameField());
    await user.type(nameField(), "Praia do Rosa{Enter}");
    left.unmount();

    render(<Harness />);
    await user.clear(nameField());
    await user.type(nameField(), "Paraty{Enter}");
    picture.resolve();

    await waitFor(() => expect(mocks.renameGroup).toHaveBeenCalledExactlyOnceWith(groupId, "Paraty"));
    await waitFor(() => expect(nameField()).toHaveValue("Paraty"));
  });

  it("never sends an empty name", async () => {
    const user = renderEditor();
    await user.clear(nameField());
    await user.tab();

    expect(mocks.renameGroup).not.toHaveBeenCalled();
    expect(nameField()).toHaveValue("Viagem");
  });

  it("saves the name when the panel closes and keeps it for another try after a failure", async () => {
    mocks.renameGroup.mockRejectedValueOnce(new RequestError("network"));
    const user = renderEditor();
    await user.clear(nameField());
    await user.type(nameField(), "Paraty");
    await user.keyboard("{Escape}");

    expect(mocks.renameGroup).toHaveBeenCalledExactlyOnceWith(groupId, "Paraty");
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledOnce());

    await user.click(screen.getByRole("button", { name: "Abrir" }));
    expect(nameField()).toHaveValue("Paraty");
    await user.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(mocks.renameGroup).toHaveBeenCalledTimes(2);
  });
});
