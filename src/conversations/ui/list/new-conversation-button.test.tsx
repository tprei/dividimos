import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NewConversationButton } from "./new-conversation-button";
import { useAppStore } from "@/store/app-store";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { Me } from "@/people/domain/person";
import { router } from "@/test/next-navigation";
import { signedInUser, person, acceptedMembers, snapshot, membership } from "@/test/store-fixtures";
vi.mock("@/groups/application/find-person", () => mutationsGroup);
vi.mock("@/groups/application/start-direct-message", () => mutationsGroup);

const mutationsGroup = vi.hoisted(() => ({
  startDirectMessage: vi.fn().mockResolvedValue({ groupId: "dm-new", created: true }),
  findPersonByHandle: vi.fn().mockResolvedValue(null),
}));

const me: Me = signedInUser({ id: "user-me", name: "Alice Souza" });

const bob = person({ id: "user-bob", handle: "bob", name: "Bob Silva" });
const carol = person({ id: "user-carol", handle: "carol", name: "Carol Souza" });

function seedStoreWithContacts() {
  const group: GroupSnapshot = snapshot("g-1", {
    group: { name: "Viagem", creatorId: me.id },
    members: acceptedMembers("g-1", me, bob, carol),
    lastActivityAt: "2026-01-01T00:00:00Z",
  });

  useAppStore.setState({
    hydrated: true,
    me,
    groups: { [group.group.id]: group },
    groupOrder: [group.group.id],
  });
}

describe("NewConversationButton", () => {
  beforeEach(() => {
    seedStoreWithContacts();
  });

  it("opens dialog on click and displays known contacts from store groups", async () => {
    render(<NewConversationButton />);

    const fab = screen.getByLabelText("Nova conversa");
    fireEvent.click(fab);

    expect(screen.getByText("Nova conversa")).toBeDefined();
    expect(screen.getByText("Bob Silva")).toBeDefined();
    expect(screen.getByText("Carol Souza")).toBeDefined();
  });

  it("clicking a contact initiates DM creation and navigates", async () => {
    render(<NewConversationButton />);

    fireEvent.click(screen.getByLabelText("Nova conversa"));

    const bobBtn = screen.getByText("Bob Silva");
    fireEvent.click(bobBtn);

    await waitFor(() => {
      expect(mutationsGroup.startDirectMessage).toHaveBeenCalledWith(bob.id);
      expect(router.push).toHaveBeenCalledWith(`/app/conversations/${bob.id}`);
    });
  });

  it("searches users by handle with debounce", async () => {
    const user = userEvent.setup();
    mutationsGroup.findPersonByHandle.mockResolvedValue(
      person({ id: "user-daniel", handle: "daniel", name: "Daniel Santos" }),
    );

    render(<NewConversationButton />);

    fireEvent.click(screen.getByLabelText("Nova conversa"));

    const input = screen.getByPlaceholderText("buscar por handle");
    await user.type(input, "daniel");

    await waitFor(
      () => {
        expect(mutationsGroup.findPersonByHandle).toHaveBeenCalledWith("daniel");
        expect(screen.getByText("Daniel Santos")).toBeDefined();
      },
      { timeout: 1500 },
    );
  });

  it("shows a Buscando… placeholder while the handle lookup is in flight", async () => {
    const lookup = Promise.withResolvers<null>();
    mutationsGroup.findPersonByHandle.mockReturnValueOnce(lookup.promise);
    const user = userEvent.setup();
    render(<NewConversationButton />);
    fireEvent.click(screen.getByLabelText("Nova conversa"));

    await user.type(screen.getByPlaceholderText("buscar por handle"), "daniel");
    await waitFor(
      () => {
        expect(mutationsGroup.findPersonByHandle).toHaveBeenCalledWith("daniel");
      },
      { timeout: 1500 },
    );
    expect(screen.getByRole("status", { name: "Buscando…" })).toBeInTheDocument();

    lookup.resolve(null);
    expect(await screen.findByText("Nenhum usuário encontrado com @daniel")).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Buscando…" })).not.toBeInTheDocument();
  });

  it("shows no search placeholder for a one-character handle", async () => {
    const user = userEvent.setup();
    render(<NewConversationButton />);
    fireEvent.click(screen.getByLabelText("Nova conversa"));

    await user.type(screen.getByPlaceholderText("buscar por handle"), "@a");

    expect(screen.queryByRole("status", { name: "Buscando…" })).not.toBeInTheDocument();
  });

  it("recognizes an existing DM through the projection when the counterpart membership is gone", async () => {
    const user = userEvent.setup();
    useAppStore.setState({
      hydrated: true,
      me,
      groups: {
        "g-1": useAppStore.getState().groups["g-1"]!,
        "dm-gone": snapshot("dm-gone", {
          group: { kind: "dm", name: "", creatorId: me.id, dmUserA: me.id, dmUserB: bob.id },
          dmCounterparty: { ...bob, name: "Conta excluída" },
          members: [membership("dm-gone", me)],
          lastActivityAt: "2026-01-01T00:00:00Z",
        }),
      },
      groupOrder: ["g-1", "dm-gone"],
    });
    mutationsGroup.findPersonByHandle.mockResolvedValue(bob);

    render(<NewConversationButton />);

    fireEvent.click(screen.getByLabelText("Nova conversa"));
    await user.type(screen.getByPlaceholderText("buscar por handle"), "bob");

    await waitFor(
      () => {
        expect(screen.getByText("Conversa já existe")).toBeDefined();
      },
      { timeout: 1500 },
    );
  });
});
