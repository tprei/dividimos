import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { RoomJoin } from "@/rooms/ui/join/room-join";
import { requestErrorMessage } from "@/shared/kernel/request-error";

vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn() }) }));

describe("RoomJoin", () => {
  it("validates and trims the no-login display name", async () => {
    const user = userEvent.setup();
    const onJoin = vi.fn();
    render(
      <RoomJoin
        identity={{ status: "guest" }}
        onRetryIdentity={vi.fn()}
        pending={false}
        onJoin={onJoin}
      />,
    );

    expect(screen.queryByText("Quando a conta for registrada, você entra no grupo dela.")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Entrar na sala" }));
    expect(screen.getByRole("alert")).toBeVisible();
    expect(onJoin).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText("Seu nome"), "  Bia  ");
    await user.keyboard("{Enter}");
    expect(onJoin).toHaveBeenCalledWith("Bia");
  });

  it("says whose bill a typed number led to, with a way back to type another", async () => {
    const user = userEvent.setup();
    const onBack = vi.fn();
    const joining = { identity: { status: "guest" as const }, onRetryIdentity: vi.fn(), pending: false, onJoin: vi.fn(), onBack };
    const { rerender } = render(<RoomJoin {...joining} bill={{ title: "Boteco da Esquina", host: "Marina Prado" }} />);

    expect(screen.getByRole("heading", { name: "Boteco da Esquina" })).toBeInTheDocument();
    expect(screen.getByText("Marina Prado te chamou pra dividir essa conta.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Voltar" }));
    expect(onBack).toHaveBeenCalledOnce();

    rerender(<RoomJoin {...joining} />);
    expect(screen.getByRole("heading", { name: "Te chamaram pra dividir uma conta" })).toBeInTheDocument();
  });

  it("joins a connected account without asking for a name", async () => {
    const user = userEvent.setup();
    const onJoin = vi.fn();
    const { rerender } = render(
      <RoomJoin
        identity={{ status: "account", name: "Berg, Silva" }}
        onRetryIdentity={vi.fn()}
        pending={false}
        onJoin={onJoin}
      />,
    );

    expect(screen.queryByLabelText("Seu nome")).not.toBeInTheDocument();
    expect(screen.getByText("Quando a conta for registrada, você entra no grupo dela.")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Entrar na sala" }));
    expect(onJoin).toHaveBeenCalledWith("");

    rerender(
      <RoomJoin
        identity={{ status: "account", name: null }}
        onRetryIdentity={vi.fn()}
        pending={false}
        onJoin={onJoin}
      />,
    );
    expect(screen.queryByLabelText("Seu nome")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Entrar na sala" }));
    expect(onJoin).toHaveBeenCalledTimes(2);
  });

  it.each(["guest", "account"] as const)("blocks duplicate joins while %s submission is pending", async (status) => {
    const user = userEvent.setup();
    const onJoin = vi.fn();
    render(
      <RoomJoin
        identity={{ status, name: "Bia" }}
        onRetryIdentity={vi.fn()}
        pending
        onJoin={onJoin}
      />,
    );
    const button = screen.getByRole("button", { name: "Entrar na sala" });
    expect(button).toBeDisabled();
    if (status === "guest") expect(screen.getByLabelText("Seu nome")).toBeDisabled();
    await user.click(button);
    expect(onJoin).not.toHaveBeenCalled();
  });

  it("shows the identity check and a retry on failure without a join action", async () => {
    const user = userEvent.setup();
    const onRetryIdentity = vi.fn();
    const { rerender } = render(
      <RoomJoin
        identity={{ status: "loading" }}
        onRetryIdentity={onRetryIdentity}
        pending={false}
        onJoin={vi.fn()}
      />,
    );

    expect(screen.getByRole("status")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Entrar na sala" })).not.toBeInTheDocument();

    rerender(
      <RoomJoin
        identity={{ status: "error", message: requestErrorMessage(new Error()) }}
        onRetryIdentity={onRetryIdentity}
        pending={false}
        onJoin={vi.fn()}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(requestErrorMessage(new Error()));
    await user.click(screen.getByRole("button", { name: "Tentar novamente" }));
    expect(onRetryIdentity).toHaveBeenCalledOnce();
  });
});
