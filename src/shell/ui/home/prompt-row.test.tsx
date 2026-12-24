import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { UsePushNotificationsReturn } from "@/notifications/ui/use-push-notifications";
import { PromptRow } from "./prompt-row";

const mocks = vi.hoisted(() => ({ push: vi.fn(), toastSuccess: vi.fn() }));
vi.mock("@/notifications/ui/use-push-notifications", () => ({
  usePushNotifications: mocks.push,
  isPushUnasked: () => true,
}));
vi.mock("react-hot-toast", () => ({ default: { success: mocks.toastSuccess, error: vi.fn() } }));

const subscribe = vi.fn<() => Promise<void>>();
const NOT_ASKED: UsePushNotificationsReturn = {
  permission: "default",
  isSubscribed: false,
  isLoading: false,
  isInitializing: false,
  isNative: false,
  error: null,
  retry: vi.fn(),
  subscribe,
  unsubscribe: vi.fn(),
};
const SUBSCRIBED = { ...NOT_ASKED, permission: "granted", isSubscribed: true };
const DAY = 86_400_000;
const originalUserAgent = navigator.userAgent;

function useBrowser(userAgent: string) {
  Object.defineProperty(navigator, "userAgent", { value: userAgent, configurable: true });
}

const DESKTOP = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1";

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  window.__pwaInstallPrompt = null;
  mocks.push.mockReturnValue(NOT_ASKED);
  useBrowser(DESKTOP);
});

afterEach(() => {
  vi.useRealTimers();
  useBrowser(originalUserAgent);
});

describe("PromptRow", () => {
  it("explains first and asks the phone only after Ativar", async () => {
    const user = userEvent.setup();
    render(<PromptRow debtorName="Bia" />);

    expect(screen.getByText("Saiba na hora quando Bia pagar")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Me avise" }));
    const panel = within(await screen.findByRole("dialog", { name: "Quer saber na hora?" }));
    expect(subscribe).not.toHaveBeenCalled();

    await user.click(panel.getByRole("button", { name: "Ativar" }));
    expect(subscribe).toHaveBeenCalledOnce();
  });

  it("goes away with a confirmation once notifications are on", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<PromptRow />);
    await user.click(screen.getByRole("button", { name: "Me avise" }));

    mocks.push.mockReturnValue(SUBSCRIBED);
    rerender(<PromptRow />);

    expect(mocks.toastSuccess).toHaveBeenCalledExactlyOnceWith("Notificações ativadas");
    expect(screen.queryByText("Saiba na hora quando entrar conta nova")).not.toBeInTheDocument();
  });

  it("stays closed for 30 days across visits, then comes back", async () => {
    const user = userEvent.setup();
    const first = render(<PromptRow />);
    await user.click(screen.getByRole("button", { name: "Agora não" }));
    expect(screen.queryByRole("button", { name: "Me avise" })).not.toBeInTheDocument();
    first.unmount();

    const closedAt = Date.now();
    vi.useFakeTimers({ toFake: ["Date"], now: closedAt + 29 * DAY });
    const second = render(<PromptRow />);
    expect(screen.queryByRole("button", { name: "Me avise" })).not.toBeInTheDocument();
    second.unmount();

    vi.setSystemTime(closedAt + 31 * DAY);
    render(<PromptRow />);
    expect(screen.getByRole("button", { name: "Me avise" })).toBeInTheDocument();
  });

  it("answering Agora não keeps the row closed too", async () => {
    const user = userEvent.setup();
    render(<PromptRow />);
    await user.click(screen.getByRole("button", { name: "Me avise" }));
    await user.click(await screen.findByRole("button", { name: "Agora não" }));

    expect(screen.queryByRole("button", { name: "Me avise" })).not.toBeInTheDocument();
    expect(subscribe).not.toHaveBeenCalled();
  });

  it("asks a device where permission is already granted but nothing is subscribed", () => {
    mocks.push.mockReturnValue({ ...NOT_ASKED, permission: "granted", isNative: true });
    render(<PromptRow />);

    expect(screen.getByRole("button", { name: "Me avise" })).toBeInTheDocument();
  });

  it("counts refusing the browser's install window as closing the prompt", async () => {
    useBrowser("Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36");
    mocks.push.mockReturnValue(SUBSCRIBED);
    window.__pwaInstallPrompt = Object.assign(new Event("beforeinstallprompt"), {
      prompt: () => Promise.resolve(),
      userChoice: Promise.resolve({ outcome: "dismissed" as const }),
    });
    const user = userEvent.setup();
    const first = render(<PromptRow />);

    await user.click(screen.getByRole("button", { name: "Instalar" }));

    await waitFor(() => expect(screen.queryByRole("button", { name: "Instalar" })).not.toBeInTheDocument());
    first.unmount();
    render(<PromptRow />);
    expect(screen.queryByRole("button", { name: "Instalar" })).not.toBeInTheDocument();
  });

  it("shows one prompt at a time on a phone that could use both", () => {
    useBrowser(IPHONE);
    render(<PromptRow />);

    expect(screen.getByRole("button", { name: "Me avise" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Instalar" })).not.toBeInTheDocument();
  });

  it("offers the install guide on an iPhone, where the browser has no notifications", async () => {
    useBrowser(IPHONE);
    mocks.push.mockReturnValue({ ...NOT_ASKED, permission: "unsupported" });
    const user = userEvent.setup();
    render(<PromptRow />);

    await user.click(screen.getByRole("button", { name: "Instalar" }));
    expect(await screen.findByRole("dialog", { name: "Pôr na tela de início" })).toBeInTheDocument();
  });

  it.each([
    ["denied", { ...NOT_ASKED, permission: "denied" }],
    ["unsupported", { ...NOT_ASKED, permission: "unsupported" }],
    ["already on", SUBSCRIBED],
  ])("offers nothing on a computer when notifications are %s", (_, push) => {
    mocks.push.mockReturnValue(push);
    const { container } = render(<PromptRow />);
    expect(container).toBeEmptyDOMElement();
  });
});
