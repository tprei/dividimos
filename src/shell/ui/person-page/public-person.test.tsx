import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import toast from "react-hot-toast";
import type * as StartDirectMessageModule from "@/groups/application/start-direct-message";
import type { UserProfileWithKey } from "@/people/domain/account-key";
import type { Me, Person } from "@/people/domain/person";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { PublicPerson } from "./public-person";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const startDirectMessage = vi.hoisted(() => vi.fn());
vi.mock("@/groups/application/start-direct-message", async (importOriginal) => ({
  ...(await importOriginal<typeof StartDirectMessageModule>()),
  startDirectMessage,
}));

const blocks = vi.hoisted(() => ({
  blockUser: vi.fn<(userId: string) => Promise<void>>(),
  unblockUser: vi.fn<(userId: string) => Promise<void>>(),
  loadUserBlocks: vi.fn<() => Promise<Person[]>>(),
}));
vi.mock("@/account/application/block-person", () => blocks);

vi.mock("react-hot-toast", () => ({ default: { error: vi.fn(), success: vi.fn() } }));

const profile: UserProfileWithKey = {
  id: "user-123",
  handle: "bruno",
  name: "Bruno Alves",
  avatarUrl: null,
  isBot: false,
  key: null,
};

const me: Me = {
  id: "user-1",
  handle: "ana",
  name: "Ana Costa",
  avatarUrl: null,
  isBot: false,
  email: "ana@test.com",
  onboarded: true,
  notificationPreferences: {},
};

function renderPerson(): UserEvent {
  render(<PublicPerson profile={profile} />);
  return userEvent.setup();
}

async function openMenu(user: UserEvent) {
  await user.click(screen.getByRole("button", { name: "Mais opções" }));
  return within(await screen.findByRole("dialog", { name: "Mais opções" }));
}

beforeEach(() => {
  vi.clearAllMocks();
  useAppStore.getState().reset();
  useAppStore.setState({ hydrated: true, me, bootstrapStatus: "ready" });
  startDirectMessage.mockResolvedValue({ groupId: "group-abc", created: true });
  blocks.blockUser.mockResolvedValue(undefined);
  blocks.loadUserBlocks.mockResolvedValue([]);
});

describe("PublicPerson", () => {
  it("says that a stranger and you have nothing shared yet", () => {
    renderPerson();

    expect(screen.getByRole("heading", { name: "Bruno Alves" })).toBeInTheDocument();
    expect(screen.getByText("Vocês ainda não dividiram nada.")).toBeInTheDocument();
  });

  it("holds the screen until your groups are read, so nobody known is called a stranger", () => {
    useAppStore.setState({ bootstrapStatus: "loading" });
    renderPerson();

    expect(screen.getByRole("status", { name: "Carregando" })).toBeInTheDocument();
    expect(screen.queryByText("Vocês ainda não dividiram nada.")).not.toBeInTheDocument();
  });

  it("opens the conversation, creating it when there is none", async () => {
    const user = renderPerson();
    await user.click(screen.getByRole("button", { name: "Mandar mensagem" }));

    expect(startDirectMessage).toHaveBeenCalledExactlyOnceWith("user-123");
    await waitFor(() => expect(push).toHaveBeenCalledWith("/app/conversations/user-123"));
  });

  it("starts a bill with the person", async () => {
    const user = renderPerson();
    await user.click(screen.getByRole("button", { name: "Dividir uma conta" }));

    await waitFor(() => {
      expect(push).toHaveBeenCalledWith("/app/bill/new?dm=user-123&groupId=group-abc&type=single_amount");
    });
  });

  it("says which action it is opening and holds the other one until it opens", async () => {
    startDirectMessage.mockReturnValue(new Promise(() => {}));
    const user = renderPerson();
    await user.click(screen.getByRole("button", { name: "Mandar mensagem" }));

    expect(screen.getByRole("button", { name: "Abrindo conversa…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Dividir uma conta" })).toBeDisabled();
  });

  it("says why the conversation did not open and lets the person try again", async () => {
    startDirectMessage.mockRejectedValue(new RequestError("member_excluded"));
    const user = renderPerson();
    await user.click(screen.getByRole("button", { name: "Mandar mensagem" }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("Essa pessoa não está aceitando conversas suas.");
    });
    expect(screen.getByRole("button", { name: "Mandar mensagem" })).toBeEnabled();
  });

  it("offers only unblocking for someone you blocked", async () => {
    useAppStore.getState().applyUserBlocks([profile]);
    const user = renderPerson();

    expect(screen.getByRole("button", { name: "Desbloquear pessoa" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Mandar mensagem" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Dividir uma conta" })).not.toBeInTheDocument();
    const menu = await openMenu(user);
    expect(menu.queryByRole("button", { name: /loquear pessoa/ })).not.toBeInTheDocument();
  });

  it("holds the block action until the block list loads", async () => {
    const list = Promise.withResolvers<Person[]>();
    blocks.loadUserBlocks.mockReturnValueOnce(list.promise);
    const user = renderPerson();
    const menu = await openMenu(user);

    expect(menu.getByRole("button", { name: "Bloquear pessoa" })).toBeDisabled();
    expect(menu.getByRole("button", { name: "Bloquear pessoa" })).toHaveAttribute("aria-busy", "true");
    list.resolve([]);
    await waitFor(() => expect(menu.getByRole("button", { name: "Bloquear pessoa" })).toBeEnabled());
  });

  it("retries the block list from the menu", async () => {
    blocks.loadUserBlocks.mockRejectedValueOnce(new RequestError("network"));
    const user = renderPerson();
    const menu = await openMenu(user);

    expect(await menu.findByRole("alert")).toBeInTheDocument();
    expect(menu.getByRole("button", { name: "Bloquear pessoa" })).toBeDisabled();
    await user.click(menu.getByRole("button", { name: "Tentar de novo" }));
    await waitFor(() => expect(menu.getByRole("button", { name: "Bloquear pessoa" })).toBeEnabled());
    expect(menu.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("blocks only after confirmation", async () => {
    blocks.blockUser.mockImplementation(async () => {
      useAppStore.getState().applyUserBlocks([profile]);
    });
    const user = renderPerson();
    const menu = await openMenu(user);
    await waitFor(() => expect(menu.getByRole("button", { name: "Bloquear pessoa" })).toBeEnabled());
    await user.click(menu.getByRole("button", { name: "Bloquear pessoa" }));

    const confirmation = await screen.findByRole("alertdialog", { name: "Bloquear @bruno?" });
    expect(blocks.blockUser).not.toHaveBeenCalled();
    await user.click(within(confirmation).getByRole("button", { name: "Bloquear" }));

    expect(blocks.blockUser).toHaveBeenCalledExactlyOnceWith("user-123");
    expect(await screen.findByRole("button", { name: "Desbloquear pessoa" })).toBeInTheDocument();
  });

  it("keeps the confirmation open with the error when the server refuses", async () => {
    blocks.blockUser.mockRejectedValue(new RequestError("unauthenticated"));
    const user = renderPerson();
    const menu = await openMenu(user);
    await waitFor(() => expect(menu.getByRole("button", { name: "Bloquear pessoa" })).toBeEnabled());
    await user.click(menu.getByRole("button", { name: "Bloquear pessoa" }));
    const confirmation = within(await screen.findByRole("alertdialog", { name: "Bloquear @bruno?" }));
    await user.click(confirmation.getByRole("button", { name: "Bloquear" }));

    expect(await confirmation.findByRole("alert")).toBeInTheDocument();
    expect(useAppStore.getState().blockedUsers).toEqual([]);
  });

  it("unblocks on one tap, showing that it is on its way", async () => {
    useAppStore.getState().applyUserBlocks([profile]);
    const unblocking = Promise.withResolvers<void>();
    blocks.unblockUser.mockImplementation(async () => {
      await unblocking.promise;
      useAppStore.getState().applyUserBlocks([]);
    });
    const user = renderPerson();
    await user.click(screen.getByRole("button", { name: "Desbloquear pessoa" }));

    expect(blocks.unblockUser).toHaveBeenCalledExactlyOnceWith("user-123");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Desbloqueando…" })).toBeDisabled();

    unblocking.resolve();
    expect(await screen.findByRole("button", { name: "Mandar mensagem" })).toBeEnabled();
  });

  it("opens the report from the menu", async () => {
    const user = renderPerson();
    const menu = await openMenu(user);
    await user.click(menu.getByRole("button", { name: "Denunciar pessoa" }));

    expect(await screen.findByRole("dialog", { name: "Denunciar pessoa" })).toBeInTheDocument();
  });
});
