import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Me, Person } from "@/people/domain/person";
import { useAppStore } from "@/store/app-store";
import { ProfileEditForm } from "./profile-edit-form";

const mocks = vi.hoisted(() => ({
  findPersonByHandle: vi.fn(),
  updateProfile: vi.fn(),
  toastError: vi.fn(),
}));
vi.mock("@/groups/application/find-person", () => ({ findPersonByHandle: mocks.findPersonByHandle }));
vi.mock("@/account/application/update-profile", () => ({ updateProfile: mocks.updateProfile }));
vi.mock("react-hot-toast", () => ({ default: { error: mocks.toastError } }));

const me: Me = {
  id: "u1",
  name: "Ana Souza",
  handle: "ana",
  email: "ana@test.com",
  avatarUrl: null,
  isBot: false,
  onboarded: true,
  notificationPreferences: {},
};

async function typeHandle(handle: string) {
  const user = userEvent.setup();
  const view = render(<ProfileEditForm me={me} onDone={vi.fn()} />);
  const field = screen.getByRole("textbox", { name: "Handle" });
  await user.clear(field);
  await user.type(field, handle);
  return { field, ...view };
}

beforeEach(() => {
  vi.resetAllMocks();
  useAppStore.getState().reset();
  useAppStore.setState({ me });
  mocks.findPersonByHandle.mockResolvedValue(null);
  mocks.updateProfile.mockResolvedValue(me);
});

describe("ProfileEditForm", () => {
  it("does not save a half-typed @ when only the window loses focus", async () => {
    const { field } = await typeHandle("ana_s");

    await act(async () => {
      fireEvent.focusOut(field);
    });

    expect(field).toHaveFocus();
    expect(mocks.findPersonByHandle).not.toHaveBeenCalled();
    expect(mocks.updateProfile).not.toHaveBeenCalled();
  });

  it("finishes checking a new @ after the screen is left and saves it", async () => {
    const lookup = Promise.withResolvers<Person | null>();
    mocks.findPersonByHandle.mockReturnValue(lookup.promise);
    const { unmount } = await typeHandle("ana_souza");

    unmount();
    expect(mocks.updateProfile).not.toHaveBeenCalled();
    await act(async () => lookup.resolve(null));

    await waitFor(() => expect(mocks.updateProfile).toHaveBeenCalledExactlyOnceWith({ handle: "ana_souza" }));
  });

  it("says so when the @ turns out to be taken after the screen is left", async () => {
    const lookup = Promise.withResolvers<Person | null>();
    mocks.findPersonByHandle.mockReturnValue(lookup.promise);
    const { unmount } = await typeHandle("bia");

    unmount();
    await act(async () => lookup.resolve({ id: "u2", handle: "bia", name: "Bia", avatarUrl: null, isBot: false }));

    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith("@bia já está em uso. Seu @ não mudou."),
    );
    expect(mocks.updateProfile).not.toHaveBeenCalled();
  });

  it("does not let the late check of an older @ overwrite a newer one", async () => {
    const older = Promise.withResolvers<Person | null>();
    mocks.findPersonByHandle.mockImplementation((handle: string) =>
      handle === "ana_um" ? older.promise : Promise.resolve(null),
    );
    const first = await typeHandle("ana_um");
    first.unmount();

    await typeHandle("ana_dois");
    await userEvent.setup().tab();
    await waitFor(() => expect(mocks.updateProfile).toHaveBeenCalledExactlyOnceWith({ handle: "ana_dois" }));
    await act(async () => older.resolve(null));

    expect(mocks.updateProfile).toHaveBeenCalledExactlyOnceWith({ handle: "ana_dois" });
  });

  it("never sends a queued @ after a newer one was requested in another screen", async () => {
    const slow = Promise.withResolvers<Me>();
    mocks.updateProfile.mockReturnValueOnce(slow.promise);
    const first = await typeHandle("ana_um");
    const user = userEvent.setup();
    await user.tab();
    await waitFor(() => expect(mocks.updateProfile).toHaveBeenCalledTimes(1));
    await user.clear(first.field);
    await user.type(first.field, "ana_dois");
    await user.tab();
    await waitFor(() => expect(mocks.findPersonByHandle).toHaveBeenCalledWith("ana_dois", expect.anything()));
    first.unmount();

    await typeHandle("ana_tres");
    await userEvent.setup().tab();
    expect(await screen.findByText("Salvando…")).toBeInTheDocument();
    expect(mocks.updateProfile.mock.calls).toEqual([[{ handle: "ana_um" }]]);
    await act(async () => slow.resolve(me));

    await waitFor(() => expect(mocks.updateProfile).toHaveBeenCalledTimes(2));
    expect(mocks.updateProfile.mock.calls).toEqual([[{ handle: "ana_um" }], [{ handle: "ana_tres" }]]);
  });

  it("gives up on a check that never answers", async () => {
    mocks.findPersonByHandle.mockImplementation(
      (_: string, signal: AbortSignal) =>
        new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason))),
    );
    const { unmount } = await typeHandle("ana_souza");

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    unmount();
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    vi.useRealTimers();

    expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith("Não deu para verificar @ana_souza. Seu @ não mudou.");
    expect(mocks.updateProfile).not.toHaveBeenCalled();
  });
});
