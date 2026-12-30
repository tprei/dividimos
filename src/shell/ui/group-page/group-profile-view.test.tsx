import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GroupProfileView } from "./group-profile-view";
import { useAppStore } from "@/store/app-store";
import type { GroupAvatar, GroupSnapshot } from "@/groups/domain/group";
import type { Me } from "@/people/domain/person";

const mockReadGroupPhoto = vi.hoisted(() => vi.fn());

vi.mock("@/groups/application/group-profile", () => ({
  loadGroupPhoto: mockReadGroupPhoto,
}));

const routerMock = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  prefetch: vi.fn(),
  back: vi.fn(),
}));

const saves = vi.hoisted(() => ({ changeGroupPhoto: vi.fn(), renameGroup: vi.fn() }));
vi.mock("@/groups/application/change-group-photo", () => ({ changeGroupPhoto: saves.changeGroupPhoto }));
vi.mock("@/groups/application/rename-group", () => ({ renameGroup: saves.renameGroup }));

vi.mock("next/navigation", () => ({
  useRouter: () => routerMock,
}));

vi.mock("react-hot-toast", () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/groups/application/find-person", () => ({
  findPersonByHandle: vi.fn(),
}));
vi.mock("@/groups/application/delete-group", () => ({
  deleteGroup: vi.fn(),
}));
vi.mock("@/groups/application/remove-member", () => ({
  removeMember: vi.fn(),
}));
vi.mock("@/groups/application/leave-group", () => ({
  leaveGroup: vi.fn(),
}));
vi.mock("@/groups/application/invite-member", () => ({
  inviteMember: vi.fn(),
}));

const me: Me = {
  id: "user-1",
  handle: "alice",
  name: "Alice",
  avatarUrl: null,
  isBot: false,
  email: "alice@example.com",
  onboarded: true,
  notificationPreferences: {},
};

const groupId = "g1";
const originalCreateObjectURL = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
const originalRevokeObjectURL = Object.getOwnPropertyDescriptor(URL, "revokeObjectURL");
let objectUrlCounter = 0;
const createObjectURL = vi.fn(() => `blob:http://localhost/group-photo-${++objectUrlCounter}`);
const revokeObjectURL = vi.fn();

function snapshot(avatar: GroupAvatar): GroupSnapshot {
  return {
    group: {
      id: groupId,
      kind: "group",
      name: "Viagem",
      creatorId: "user-1",
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 1,
      createdAt: "2026-01-01T00:00:00Z",
    },
    dmState: "normal",
    dmCounterparty: null,
    members: [
      {
        groupId,
        userId: "user-1",
        status: "accepted",
        invitedBy: null,
        acceptedAt: null,
        user: { id: "user-1", handle: "alice", name: "Alice", avatarUrl: null, isBot: false },
      },
      {
        groupId,
        userId: "user-2",
        status: "accepted",
        invitedBy: null,
        acceptedAt: null,
        user: { id: "user-2", handle: "carol", name: "Carol Souza", avatarUrl: null, isBot: false },
      },
    ],
    balances: [],
    guests: [],
    settlements: [],
    recentExpenses: [],
    expenseCount: 0,
    lastEventId: 1,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: "2026-01-02T00:00:00Z",
    pairwiseEdges: [],
    archivedAt: null,
    formerGuests: [],
    formerMembers: [],
    financialHistorySharedAt: null,
    overview: {
      avatar,
      spending: {
        expenseCount: 1,
        totalCents: 12000,
        participants: [
          {
            kind: "user",
            participantId: "user-1",
            user: { id: "user-1", handle: "alice", name: "Alice", avatarUrl: null, isBot: false },
            paidCents: 0,
            shareCents: 12000,
          },
        ],
      },
    },
  };
}

function renderProfile(avatar: GroupAvatar = { kind: "initials" }, shownGroupId = groupId) {
  const onClose = vi.fn();
  const onShowMembers = vi.fn();
  const { unmount } = render(
    <GroupProfileView
      groupId={shownGroupId}
      snapshot={snapshot(avatar)}
      meId={me.id}
      onClose={onClose}
      onShowMembers={onShowMembers}
      onDepart={vi.fn()}
      onShowBalances={vi.fn()}
    />,
  );
  return { onClose, onShowMembers, unmount };
}

beforeEach(() => {
  useAppStore.getState().reset();
  useAppStore.setState({ hydrated: true, me });
  vi.clearAllMocks();
  objectUrlCounter = 0;
  createObjectURL.mockReset();
  createObjectURL.mockImplementation(() => `blob:http://localhost/group-photo-${++objectUrlCounter}`);
  revokeObjectURL.mockReset();
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    writable: true,
    value: createObjectURL,
  });
  Object.defineProperty(URL, "revokeObjectURL", {
    configurable: true,
    writable: true,
    value: revokeObjectURL,
  });
  mockReadGroupPhoto.mockReset();
  mockReadGroupPhoto.mockResolvedValue(new Blob(["jpeg"], { type: "image/jpeg" }));
});

afterEach(() => {
  if (originalCreateObjectURL) {
    Object.defineProperty(URL, "createObjectURL", originalCreateObjectURL);
  } else {
    Reflect.deleteProperty(URL, "createObjectURL");
  }
  if (originalRevokeObjectURL) {
    Object.defineProperty(URL, "revokeObjectURL", originalRevokeObjectURL);
  } else {
    Reflect.deleteProperty(URL, "revokeObjectURL");
  }
});

describe("GroupProfileView", () => {
  it("shows the group identity and what the group has spent", async () => {
    const { onShowMembers } = renderProfile();
    const user = userEvent.setup();

    expect(screen.getByRole("heading", { name: "Viagem", level: 1 })).toBeInTheDocument();
    expect(screen.getByTestId("group-spending")).toHaveTextContent("120,00");

    await user.click(screen.getByRole("button", { name: /2 pessoas/ }));
    expect(onShowMembers).toHaveBeenCalledOnce();
  });

  it("shows the group photo as a full-bleed hero that carries the identity", async () => {
    renderProfile({ kind: "photo", photoId: "photo-9" });

    const photo = await screen.findByAltText("");
    expect(mockReadGroupPhoto).toHaveBeenCalledWith(groupId, "photo-9");
    expect(photo).toHaveAttribute("src", "blob:http://localhost/group-photo-1");

    // The photo is the header: the name, the member line and the only back
    // control all sit on top of the image, not in a row above it.
    const hero = photo.closest("section");
    expect(hero).not.toBeNull();
    const inHero = within(hero as HTMLElement);
    expect(inHero.getByRole("heading", { name: "Viagem" })).toBeInTheDocument();
    expect(inHero.getByText(/^Desde /)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Voltar" })).toHaveLength(1);
    expect(inHero.getByRole("button", { name: "Voltar" })).toBeInTheDocument();
    expect(photo).toHaveClass("opacity-0");
    fireEvent.load(photo);
    await waitFor(() => expect(photo).toHaveClass("opacity-100"));
  });

  it.each(["missing", "locked"])("keeps the hero and controls in place when the photo is %s", async (outcome) => {
    const reading = Promise.withResolvers<Blob | null>();
    mockReadGroupPhoto.mockReturnValueOnce(reading.promise);
    renderProfile({ kind: "photo", photoId: "photo-9" });

    const heading = screen.getByRole("heading", { name: "Viagem", level: 1 });
    const hero = heading.closest("section");
    const back = screen.getByRole("button", { name: "Voltar" });
    const initials = screen.getByText("VI");
    expect(hero).toHaveClass("aspect-square");
    expect(initials).toBeVisible();

    await act(async () => {
      if (outcome === "missing") reading.resolve(null);
      else reading.reject(new Error("locked"));
    });

    expect(screen.getByRole("heading", { name: "Viagem", level: 1 }).closest("section")).toBe(hero);
    expect(screen.getByRole("button", { name: "Voltar" })).toBe(back);
    expect(screen.getByText("VI")).toBe(initials);
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it("carries the same identity header for a group without a photo", async () => {
    const { onClose } = renderProfile({ kind: "emoji", emoji: "🍕" });
    const user = userEvent.setup();

    const heading = screen.getByRole("heading", { name: "Viagem", level: 1 });
    const hero = within(heading.closest("section") as HTMLElement);
    expect(hero.getByRole("img", { hidden: true })).toHaveTextContent("🍕");
    await user.click(hero.getByRole("button", { name: "Voltar" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("opens the avatar editor from the group avatar", async () => {
    renderProfile();
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Editar grupo" }));

    expect(screen.getByRole("dialog", { name: "Nome e foto" })).toBeInTheDocument();
  });

  it("renames a group at once while another group's picture is still being sent", async () => {
    const picture = Promise.withResolvers<void>();
    saves.changeGroupPhoto.mockReturnValueOnce(picture.promise);
    const user = userEvent.setup();
    const { unmount } = renderProfile();
    await user.click(screen.getByRole("button", { name: "Editar grupo" }));
    await user.click(screen.getByRole("radio", { name: "Praia" }));
    unmount();

    renderProfile({ kind: "initials" }, "g2");
    await user.click(screen.getByRole("button", { name: "Editar grupo" }));
    await user.type(screen.getByRole("textbox", { name: "Nome" }), "Paraty{Enter}");

    expect(saves.renameGroup).toHaveBeenCalledExactlyOnceWith("g2", "Paraty");
    await act(async () => picture.resolve());
  });
});
