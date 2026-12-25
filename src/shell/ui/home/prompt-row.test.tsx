import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { UsePushNotificationsReturn } from "@/notifications/ui/use-push-notifications";
import { InstallPrompt } from "@/shell/ui/frame/install-prompt";
import type { Me } from "@/people/domain/person";
import { PushFailure } from "@/shared/kernel/push-failure";
import { useAppStore } from "@/store/app-store";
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

const ANDROID = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36";

function signIn(id: string) {
  useAppStore.setState({ me: { id, name: "Ana", handle: "ana", email: "ana@test.com", avatarUrl: null, isBot: false, onboarded: true, notificationPreferences: {} } satisfies Me });
}

function refuseInstall() {
  window.__pwaInstallPrompt = Object.assign(new Event("beforeinstallprompt"), {
    prompt: () => Promise.resolve(),
    userChoice: Promise.resolve({ outcome: "dismissed" as const }),
  });
}

function useBrowser(userAgent: string) {
  Object.defineProperty(navigator, "userAgent", { value: userAgent, configurable: true });
}

const DESKTOP = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1";

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  signIn("u1");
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

  it("offers nothing when the notification check itself failed", () => {
    mocks.push.mockReturnValue({ ...NOT_ASKED, permission: "granted", isNative: true, error: new PushFailure("native") });
    const { container } = render(<PromptRow />);

    expect(container).toBeEmptyDOMElement();
  });

  it.each(["u1", "u2"])("offers notifications again to %s after they were accepted and the device signed out", async (nextAccount) => {
    const user = userEvent.setup();
    const first = render(<PromptRow />);
    await user.click(screen.getByRole("button", { name: "Me avise" }));
    mocks.push.mockReturnValue(SUBSCRIBED);
    first.rerender(<PromptRow />);
    first.unmount();

    signIn(nextAccount);
    mocks.push.mockReturnValue(NOT_ASKED);
    render(<PromptRow />);

    expect(screen.getByRole("button", { name: "Me avise" })).toBeInTheDocument();
  });

  it("does not ask to install right after notifications are accepted", async () => {
    useBrowser(ANDROID);
    const user = userEvent.setup();
    const first = render(<PromptRow />);
    await user.click(screen.getByRole("button", { name: "Me avise" }));
    mocks.push.mockReturnValue(SUBSCRIBED);
    first.rerender(<PromptRow />);

    expect(screen.queryByRole("button", { name: "Instalar" })).not.toBeInTheDocument();
  });

  it("keeps the X for the account that tapped it, and only for that one", async () => {
    const user = userEvent.setup();
    const first = render(<PromptRow />);
    await user.click(screen.getByRole("button", { name: "Agora não" }));
    first.unmount();

    signIn("u2");
    const second = render(<PromptRow />);
    expect(screen.getByRole("button", { name: "Me avise" })).toBeInTheDocument();
    second.unmount();

    signIn("u1");
    render(<PromptRow />);
    expect(screen.queryByRole("button", { name: "Me avise" })).not.toBeInTheDocument();
  });

  it("still offers notifications after the install window was refused outside the row", async () => {
    useBrowser(ANDROID);
    refuseInstall();
    const user = userEvent.setup();
    const landing = render(<InstallPrompt />);
    await user.click(screen.getByRole("button", { name: "Instalar no celular" }));
    landing.unmount();

    render(<PromptRow />);

    expect(screen.getByRole("button", { name: "Me avise" })).toBeInTheDocument();
  });
});
