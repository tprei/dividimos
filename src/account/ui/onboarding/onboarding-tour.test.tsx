import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { hasFinishedTour, hasSeenHoldHint } from "@/account/infrastructure/onboarding-tour-storage";
import { OnboardingTour } from "./onboarding-tour";

const GROUPS = "Junte a galera num grupo";
const NEW_BILL = "Coloque a conta";

type Control = "groups" | "new-bill";

function Screen({ controls = ["groups", "new-bill"], clear = true }: { controls?: Control[]; clear?: boolean }) {
  return (
    <>
      {controls.map((control) => (
        <button key={control} type="button" data-tour={control}>
          {control}
        </button>
      ))}
      <OnboardingTour userId="user-1" ready clear={clear} />
    </>
  );
}

beforeEach(() => localStorage.clear());

describe("OnboardingTour", () => {
  it("walks from Grupos to Nova and ends", async () => {
    const user = userEvent.setup();
    render(<Screen />);

    expect(await screen.findByRole("dialog", { name: GROUPS })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Próximo" })).toHaveFocus());
    expect(hasSeenHoldHint("user-1")).toBe(false);

    await user.click(screen.getByRole("button", { name: "Próximo" }));
    expect(await screen.findByRole("dialog", { name: NEW_BILL })).toHaveAccessibleDescription(
      /Segure para mais opções\.$/,
    );
    expect(hasSeenHoldHint("user-1")).toBe(true);
    expect(screen.queryByRole("button", { name: "Pular" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Entendi" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("can be skipped from the first step", async () => {
    const user = userEvent.setup();
    render(<Screen />);
    await screen.findByRole("dialog", { name: GROUPS });

    await user.click(screen.getByRole("button", { name: "Pular" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(hasFinishedTour("user-1")).toBe(true);
    expect(hasSeenHoldHint("user-1")).toBe(false);
  });

  it("does not come back once it has been on the screen", async () => {
    const { unmount } = render(<Screen />);
    await screen.findByRole("dialog", { name: GROUPS });
    unmount();

    render(<Screen />);
    await new Promise((resolve) => requestAnimationFrame(resolve));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("leaves out a step whose control is not on the screen", async () => {
    render(<Screen controls={["new-bill"]} />);

    expect(await screen.findByRole("dialog", { name: NEW_BILL })).toBeInTheDocument();
    expect(screen.queryByText(GROUPS)).not.toBeInTheDocument();
  });

  it("gives way to an invite that arrives while it is on", async () => {
    const { rerender } = render(<Screen />);
    await screen.findByRole("dialog", { name: GROUPS });

    rerender(<Screen clear={false} />);

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });
});
