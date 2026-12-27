import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Me } from "@/people/domain/person";
import { useMe } from "@/people/ui/use-me";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { ProfileEditForm } from "./profile-edit-form";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), findPersonByHandle: vi.fn(), toastError: vi.fn() }));
vi.mock("@/shared/backend/rpc", () => ({ rpc: mocks.rpc }));
vi.mock("@/groups/application/load-group", () => ({ loadGroup: vi.fn() }));
vi.mock("@/groups/application/find-person", () => ({ findPersonByHandle: mocks.findPersonByHandle }));
vi.mock("react-hot-toast", () => ({ default: { error: mocks.toastError } }));

const me: Me = {
  id: "u1",
  name: "Firmino Rocha",
  handle: "firmino",
  email: "firmino@test.com",
  avatarUrl: null,
  isBot: false,
  onboarded: true,
  notificationPreferences: {},
};

let stored: Me;

function Editor({ onDone = vi.fn() }: { onDone?: () => void }) {
  const current = useMe();
  return current === null ? null : <ProfileEditForm me={current} onDone={onDone} />;
}

function store(args: { p_name?: string; p_handle?: string }): Me {
  stored = { ...stored, name: args.p_name ?? stored.name, handle: args.p_handle ?? stored.handle };
  return stored;
}

async function saveAndLoseTheAnswer(label: "Nome" | "Handle", value: string) {
  const user = userEvent.setup();
  const onDone = vi.fn();
  const { unmount } = render(<Editor onDone={onDone} />);
  const field = screen.getByRole("textbox", { name: label });
  mocks.rpc.mockImplementationOnce(async (_: string, args: { p_name?: string; p_handle?: string }) => {
    store(args);
    throw new RequestError("network");
  });
  await user.clear(field);
  await user.type(field, `${value}{Enter}`);
  await screen.findByRole("button", { name: "Tentar de novo" });
  return { user, field, unmount, onDone };
}

beforeEach(() => {
  vi.resetAllMocks();
  useAppStore.getState().reset();
  useAppStore.setState({ me });
  stored = me;
  mocks.findPersonByHandle.mockImplementation(async (handle: string) => {
    if (handle === "bia") return { ...me, id: "u2", handle: "bia" };
    return handle === stored.handle ? stored : null;
  });
  mocks.rpc.mockImplementation(async (_: string, args: { p_name?: string; p_handle?: string }) => store(args));
});

describe("ProfileEditForm after a save was stored but its answer was lost", () => {
  it("sends the old name when it is typed back", async () => {
    const { user, field } = await saveAndLoseTheAnswer("Nome", "Firmino Rocha Neto");
    expect(stored.name).toBe("Firmino Rocha Neto");

    await user.clear(field);
    await user.type(field, "Firmino Rocha{Enter}");

    await waitFor(() => expect(stored.name).toBe("Firmino Rocha"));
    expect(field).toHaveValue("Firmino Rocha");
    expect(await screen.findByText("Salvo")).toBeInTheDocument();
  });

  it("sends the old @ when it is typed back", async () => {
    const { user, field } = await saveAndLoseTheAnswer("Handle", "firmino_neto");
    expect(stored.handle).toBe("firmino_neto");

    await user.clear(field);
    await user.type(field, "firmino{Enter}");

    await waitFor(() => expect(stored.handle).toBe("firmino"));
    expect(field).toHaveValue("firmino");
    expect(await screen.findByText("Salvo")).toBeInTheDocument();
  });

  it.each([
    ["Nome", "Firmino Rocha Neto", "Firmino Rocha"],
    ["Handle", "firmino_neto", "firmino"],
  ] as const)("sends what an emptied %s goes back to", async (label, lost, original) => {
    const { user, field } = await saveAndLoseTheAnswer(label, lost);

    await user.clear(field);
    await user.tab();

    expect(field).toHaveValue(original);
    await waitFor(() => expect(stored).toEqual(me));
  });

  it("sends the old @ when the screen is left with half a new one typed while the lost save was running", async () => {
    const user = userEvent.setup();
    const answer = Promise.withResolvers<Me>();
    mocks.rpc.mockImplementationOnce((_: string, args: { p_handle?: string }) => {
      store(args);
      return answer.promise;
    });
    const { unmount } = render(<Editor />);
    const field = screen.getByRole("textbox", { name: "Handle" });
    await user.clear(field);
    await user.type(field, "firmino_neto{Enter}");
    await waitFor(() => expect(stored.handle).toBe("firmino_neto"));

    await user.clear(field);
    await user.type(field, "fi");
    answer.reject(new RequestError("network"));
    await screen.findByRole("button", { name: "Tentar de novo" });
    unmount();

    await waitFor(() => expect(stored.handle).toBe("firmino"));
  });

  it("has nothing to send when the server refused the new @", async () => {
    const user = userEvent.setup();
    mocks.rpc.mockRejectedValueOnce(new RequestError("handle_taken"));
    render(<Editor />);
    const field = screen.getByRole("textbox", { name: "Handle" });
    await user.clear(field);
    await user.type(field, "firmino_neto{Enter}");
    expect(await screen.findByText("Esse @ já está em uso.")).toBeInTheDocument();

    await user.clear(field);
    await user.type(field, "firmino{Enter}");

    expect(screen.queryByText("Salvando…")).not.toBeInTheDocument();
    expect(mocks.rpc).toHaveBeenCalledOnce();
  });

  it("still sends the old @ when it is typed back after a second new one was refused", async () => {
    const { user, field } = await saveAndLoseTheAnswer("Handle", "firmino_neto");
    mocks.rpc.mockRejectedValueOnce(new RequestError("handle_taken"));
    await user.clear(field);
    await user.type(field, "suporte{Enter}");
    expect(await screen.findByText("Esse @ já está em uso.")).toBeInTheDocument();
    expect(stored.handle).toBe("firmino_neto");

    await user.clear(field);
    await user.type(field, "firmino{Enter}");

    await waitFor(() => expect(stored.handle).toBe("firmino"));
  });

  it("keeps the new @ for another try when Pronto was tapped while it was saving", async () => {
    const user = userEvent.setup();
    const answer = Promise.withResolvers<Me>();
    mocks.rpc.mockReturnValueOnce(answer.promise);
    render(<Editor />);
    const field = screen.getByRole("textbox", { name: "Handle" });
    await user.clear(field);
    await user.type(field, "firmino_neto{Enter}");
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledOnce());
    await user.click(screen.getByRole("button", { name: "Pronto" }));
    answer.reject(new RequestError("network"));

    await user.click(await screen.findByRole("button", { name: "Tentar de novo" }));

    await waitFor(() => expect(stored.handle).toBe("firmino_neto"));
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
  });

  it("stays open after Pronto until the old @ typed back is saved", async () => {
    const { user, field, onDone } = await saveAndLoseTheAnswer("Handle", "firmino_neto");
    const landing = Promise.withResolvers<void>();
    mocks.rpc.mockImplementationOnce(async (_: string, args: { p_handle?: string }) => {
      await landing.promise;
      return store(args);
    });
    await user.clear(field);
    await user.type(field, "firmino");
    fireEvent.click(screen.getByRole("button", { name: "Pronto" }));

    expect(await screen.findByRole("button", { name: "Salvando…" })).toBeDisabled();
    expect(onDone).not.toHaveBeenCalled();
    landing.resolve();
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    expect(stored.handle).toBe("firmino");
  });

  it.each(["fi", "bia"])("sends the old @ when the screen is left with @%s, which cannot be saved", async (typed) => {
    const { user, field, unmount } = await saveAndLoseTheAnswer("Handle", "firmino_neto");

    await user.clear(field);
    await user.type(field, typed);
    unmount();

    await waitFor(() => expect(stored.handle).toBe("firmino"));
  });
});
