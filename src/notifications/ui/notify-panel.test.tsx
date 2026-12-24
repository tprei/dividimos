import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PushFailure } from "@/shared/kernel/push-failure";
import type { UsePushNotificationsReturn } from "@/notifications/ui/use-push-notifications";
import { NotifyPanel } from "./notify-panel";

const push: UsePushNotificationsReturn = {
  permission: "default",
  isSubscribed: false,
  isLoading: false,
  isInitializing: false,
  isNative: false,
  error: null,
  retry: vi.fn(),
  subscribe: vi.fn(),
  unsubscribe: vi.fn(),
};

function renderPanel(state: Partial<UsePushNotificationsReturn>) {
  const onClose = vi.fn();
  render(<NotifyPanel open push={{ ...push, ...state }} onAllowed={vi.fn()} onDecline={vi.fn()} onClose={onClose} />);
  return { onClose, user: userEvent.setup() };
}

beforeEach(() => vi.clearAllMocks());

describe("NotifyPanel", () => {
  it("waits for the phone's answer without closing", async () => {
    const { onClose, user } = renderPanel({ isLoading: true });

    expect(screen.getByRole("button", { name: "Ativando…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Agora não" })).toBeDisabled();
    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("says why it failed and tries again", async () => {
    const { user } = renderPanel({ error: new PushFailure("server") });

    expect(screen.getByRole("alert")).not.toBeEmptyDOMElement();
    await user.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(push.retry).toHaveBeenCalledOnce();
    expect(push.subscribe).not.toHaveBeenCalled();
  });

  it("sends a person who blocked notifications to the phone's settings", () => {
    renderPanel({ permission: "denied", isNative: true, error: new PushFailure("denied") });

    expect(screen.getByRole("dialog", { name: "As notificações estão bloqueadas" })).toHaveAccessibleDescription(
      "Libere as notificações do Dividimos nos ajustes do celular.",
    );
    expect(screen.queryByRole("button", { name: "Ativar" })).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
